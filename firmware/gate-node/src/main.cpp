#include <Arduino.h>
#include <MQTT.h>
#include <WiFi.h>
#include <esp_system.h>
#include <esp_timer.h>
#include <lwip/sockets.h>

#include <algorithm>
#include <atomic>
#include <cstdio>
#include <cstring>
#include <mutex>

#include "gate.h"
#include "rfid_reader.h"
#include "../../common/status-publisher.h"

#if __has_include("local_config.h")
#include "local_config.h"
#else
#include "local_config.example.h"
#endif
#include "direction_config.h"
#include "../../common/wifi-station.h"
#if ORFIO_GATE_BENCH
#include "bench_sample.h"
#endif


#ifndef ORFIO_BENCH_WIFI
#define ORFIO_BENCH_WIFI 0
#endif
#ifndef ORFIO_BENCH_OTA
#define ORFIO_BENCH_OTA 0
#endif
#ifndef ORFIO_BENCH_OTA_PASSWORD
#define ORFIO_BENCH_OTA_PASSWORD ""
#endif
#if ORFIO_BENCH_OTA && !ORFIO_BENCH_WIFI
#error "Gate OTA requires the wireless diagnostic task"
#endif
#if ORFIO_GATE_BENCH || ORFIO_BENCH_WIFI
#include "bench_sample.h"
#endif
#if ORFIO_BENCH_WIFI
#include <WebServer.h>
#include <ESPmDNS.h>
#if ORFIO_BENCH_OTA
#include <ArduinoOTA.h>
#endif
#endif

#ifndef ORFIO_ENABLE_GATE_SESSION
#define ORFIO_ENABLE_GATE_SESSION 0
#endif

#ifndef ORFIO_ENABLE_STATUS
#define ORFIO_ENABLE_STATUS 0
#endif

namespace {

constexpr char firmwareVersion[] = "gate-direction-1.1.0";
constexpr uint64_t readerPollMs = 25;
constexpr int connectTimeoutMs = 500;
constexpr int mqttControlTimeoutMs = 350;
constexpr uint64_t pingSpacingMs = ORFIO_PING_QUIET_MS;
constexpr uint64_t maxPairSkewMs = ORFIO_PAIR_MAX_SKEW_MS;
constexpr unsigned echoTimeoutUs = 25000;

constexpr bool outputPin(int pin) {
    return pin == 4 || pin == 13 || pin == 14 || pin == 18 || pin == 19 ||
           pin == 21 || pin == 22 || pin == 23 || pin == 25 || pin == 26 ||
           pin == 27 || pin == 32 || pin == 33;
}

constexpr bool inputPin(int pin) {
    return outputPin(pin) || pin == 34 || pin == 35 || pin == 36 || pin == 39;
}

static_assert(outputPin(ORFIO_RFID_SCK) && inputPin(ORFIO_RFID_MISO) &&
              outputPin(ORFIO_RFID_MOSI) && outputPin(ORFIO_RFID_CS) &&
              outputPin(ORFIO_RFID_RST), "Use safe classic ESP32 GPIOs for the RFID wiring");
static_assert(ORFIO_RFID_SCK != ORFIO_RFID_MISO && ORFIO_RFID_SCK != ORFIO_RFID_MOSI &&
              ORFIO_RFID_SCK != ORFIO_RFID_CS && ORFIO_RFID_SCK != ORFIO_RFID_RST &&
              ORFIO_RFID_MISO != ORFIO_RFID_MOSI && ORFIO_RFID_MISO != ORFIO_RFID_CS &&
              ORFIO_RFID_MISO != ORFIO_RFID_RST && ORFIO_RFID_MOSI != ORFIO_RFID_CS &&
              ORFIO_RFID_MOSI != ORFIO_RFID_RST && ORFIO_RFID_CS != ORFIO_RFID_RST,
              "Each RFID signal needs a separate GPIO");
static_assert(ORFIO_MQTT_PORT > 0 && ORFIO_MQTT_PORT <= 65535, "Invalid MQTT port");

constexpr bool separateFromRfid(int pin) {
    return pin != ORFIO_RFID_SCK && pin != ORFIO_RFID_MISO && pin != ORFIO_RFID_MOSI &&
           pin != ORFIO_RFID_CS && pin != ORFIO_RFID_RST;
}
static_assert(outputPin(ORFIO_S1_TRIG) && outputPin(ORFIO_S2_TRIG) &&
              inputPin(ORFIO_S1_ECHO) && inputPin(ORFIO_S2_ECHO), "Unsafe ultrasonic GPIO");
static_assert(separateFromRfid(ORFIO_S1_TRIG) && separateFromRfid(ORFIO_S1_ECHO) &&
              separateFromRfid(ORFIO_S2_TRIG) && separateFromRfid(ORFIO_S2_ECHO), "Ultrasonic/RFID GPIO conflict");
static_assert(ORFIO_S1_TRIG != ORFIO_S1_ECHO && ORFIO_S1_TRIG != ORFIO_S2_TRIG &&
              ORFIO_S1_TRIG != ORFIO_S2_ECHO && ORFIO_S1_ECHO != ORFIO_S2_TRIG &&
              ORFIO_S1_ECHO != ORFIO_S2_ECHO && ORFIO_S2_TRIG != ORFIO_S2_ECHO,
              "Ultrasonic GPIOs must be distinct");
static_assert(ORFIO_PASSAGE_ENTER_MM >= 20 && ORFIO_PASSAGE_CLEAR_MM > ORFIO_PASSAGE_ENTER_MM &&
              ORFIO_PASSAGE_CLEAR_MM <= 4000 && ORFIO_PASSAGE_STABLE_PAIRS >= 1 &&
              ORFIO_PASSAGE_STABLE_PAIRS <= 4 && ORFIO_PASSAGE_TIMEOUT_MS >= 1000,
              "Invalid passage configuration");
static_assert(pingSpacingMs >= 60 && maxPairSkewMs > pingSpacingMs &&
              ORFIO_PAIR_MAX_GAP_MS > maxPairSkewMs &&
              ORFIO_PASSAGE_TIMEOUT_MS > ORFIO_PAIR_MAX_GAP_MS,
              "Invalid ultrasonic acquisition timing");

RfidReader reader(ORFIO_RFID_SCK, ORFIO_RFID_MISO, ORFIO_RFID_MOSI, ORFIO_RFID_CS, ORFIO_RFID_RST);
orfio::CardPresence presence;
orfio::Delivery delivery;
std::mutex deliveryMutex;
std::atomic<uint32_t> wifiEpoch{0};
uint32_t mqttEpoch = 0; // Guarded by deliveryMutex.
uint64_t bootUptime = 0;
IPAddress brokerAddress;
bool readerReady = false;
#if ORFIO_GATE_BENCH
static_assert(ORFIO_BENCH_SENSOR_MASK >= 0 && ORFIO_BENCH_SENSOR_MASK <= 3, "Invalid bench sensor mask");
constexpr unsigned sensorMask = ORFIO_BENCH_SENSOR_MASK;
#else
constexpr unsigned sensorMask = 3;
#endif
#if ORFIO_GATE_BENCH || ORFIO_BENCH_WIFI
BenchSample bench;
#endif

uint64_t uptimeMs() {
    return static_cast<uint64_t>(esp_timer_get_time()) / 1000;
}


#if ORFIO_BENCH_WIFI
// The sensor loop owns BenchSample. Only a bounded formatted copy crosses tasks.
std::mutex wirelessSnapshotMutex;
char wirelessSnapshot[320]{};
// Bench-only bounded history of actual paired decisions, not periodic USB snapshots.
struct PairTrace {
    uint32_t seq = 0;
    uint64_t t1 = 0, t2 = 0, gap = 0;
    unsigned mm1 = 0, mm2 = 0, zone1 = 0, zone2 = 0;
    unsigned before = 0, after = 0, event = 0;
    bool coherent = false;
};
constexpr unsigned traceCapacity = 64;
constexpr unsigned traceBatch = 24;
std::mutex traceMutex;
PairTrace pairTrace[traceCapacity];
uint32_t traceSequence = 0;
void recordPair(PairTrace row) {
    const std::lock_guard<std::mutex> lock(traceMutex);
    row.seq = ++traceSequence;
    pairTrace[(row.seq - 1) % traceCapacity] = row;
}
const char benchPage[] PROGMEM = R"ORFIOHTML(
<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Orfio | Gate bench</title>
<style>
*{box-sizing:border-box}body{font:16px system-ui,sans-serif;background:#101821;color:#e9eff5;margin:0;padding:20px;max-width:1000px;margin:auto}h1{font-size:26px;margin:0}small,p{color:#aebccc}header{display:flex;justify-content:space-between;align-items:center;gap:12px}section{background:#1b2836;border:1px solid #344557;border-radius:12px;padding:16px;margin:12px 0}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(135px,1fr));gap:12px}.metric{font-size:26px;font-weight:650;margin:8px 0}.meter{height:8px;background:#354353;border-radius:8px;overflow:hidden}.meter i{display:block;height:100%;background:#62aaf4;width:0}button,select,input{font:inherit;padding:9px;border:1px solid #50677c;border-radius:6px;background:#25394c;color:white;margin:4px}button:disabled{opacity:.45}canvas{width:100%;height:230px;display:block}.good{color:#75daa4}.bad{color:#ffb875}#status{font-weight:700}#history{white-space:pre-wrap;max-height:160px;overflow:auto;font:13px monospace}
</style>
<header><div><h1>Orfio Gate Bench</h1><small>Read-only hardware diagnostics</small></div><span id="status" class="bad">Waiting</span></header>
<section class="grid"><div><small>S1 distance / zone</small><div id="s1" class="metric">—</div><div class="meter"><i id="bar1"></i></div></div><div><small>S2 distance / zone</small><div id="s2" class="metric">—</div><div class="meter"><i id="bar2"></i></div></div><div><small>Direction</small><div id="phase" class="metric">—</div></div></section>
<section class="grid"><div><small>Entry</small><div class="metric" id="entries">—</div></div><div><small>Exit</small><div class="metric" id="exits">—</div></div><div><small>Invalid pairs</small><div class="metric" id="invalid">—</div></div><div><small>Pair gap / skew</small><div id="timing">—</div></div><div><small>RFID</small><div id="rfid">—</div></div></section>
<section><h2>Live distance history</h2><small style="color:#62aaf4">S1</small> · <small style="color:#75daa4">S2</small> · <small>Dashed: configured thresholds. Invalid readings break lines.</small><canvas id="graph" width="900" height="230" aria-label="Recent sensor distances"></canvas><button id="freeze">Pause chart</button><button id="save">Export observed samples</button><small>Browser snapshots; not a complete raw acquisition trace.</small></section>
<section><h2>Actual paired decisions</h2><p id="traceStatus">Waiting for pair history…</p><div id="pairStates" class="grid"></div><div id="pairHistory" style="overflow:auto;max-height:300px;font:13px monospace;white-space:pre"></div><small>Decision input from firmware, not browser snapshots. Unknown zones, skew and rejected transitions are shown as observations, not inferred exact reset causes.</small></section>
<section><h2>Crossing trial</h2><select id="expected"><option>entry</option><option>exit</option><option>none</option></select><button id="start" disabled>Start trial</button><button id="end" disabled>End trial</button><p id="trial">Start with both sensors clear and idle.</p><div id="history"></div></section>
<script>
'use strict';
const $=id=>document.getElementById(id), zones=['unknown','clear','occupied'], phases=['unarmed','idle','first only','both','second only'];
let samples=[], trials=[], active=null, last=null, lastSeen=0, paused=false, live=false;
let pairRows=[], pairBoot=null, pairSeq=0, lostPairs=0;
async function pollPairs(){
 const ac=new AbortController(),timer=setTimeout(()=>ac.abort(),4000);
 try{
  const res=await fetch('/trace',{cache:'no-store',signal:ac.signal});if(!res.ok)throw Error('trace');
  const data=await res.json();
  if(!Array.isArray(data.rows)||!Number.isInteger(data.boot))throw Error('frame');
  if(pairBoot!==data.boot){pairBoot=data.boot;pairSeq=0;pairRows=[];lostPairs=0}
  for(const p of data.rows){
   if(p.seq<=pairSeq)continue;
   if(pairSeq&&p.seq!==pairSeq+1)lostPairs+=p.seq-pairSeq-1;
   pairSeq=p.seq;pairRows.push(p);
  }
  if(pairRows.length>2400)pairRows.splice(0,pairRows.length-2400);
  const p=pairRows[pairRows.length-1];
  $('traceStatus').textContent='Pair #'+pairSeq+' · '+lostPairs+' missing between received batches · '+pairRows.length+' retained';
  if(p){
   $('pairStates').replaceChildren();
   for(const [name,value] of [['S1 decision zone',zones[p.z1]],['S2 decision zone',zones[p.z2]],['Previous → next',phases[p.before]+' → '+phases[p.after]],['Observation',!p.coherent?'Pair skew rejected':!p.z1||!p.z2?'Unknown echo/zone':p.event?'Completed '+(p.event===1?'entry':'exit'):p.before!==0&&p.after===0?'Returned to unarmed':'No completed passage']]){
    const el=document.createElement('div'), label=document.createElement('small'), v=document.createElement('div');label.textContent=name;v.textContent=value;el.append(label,v);$('pairStates').append(el);
   }
   $('pairHistory').textContent=['Pair | time ms | S1 mm / zone | S2 mm / zone | state | event',...pairRows.slice(-14).reverse().map(q=>q.seq+' | '+q.t2+' | '+q.mm1+' / '+zones[q.z1]+' | '+q.mm2+' / '+zones[q.z2]+' | '+phases[q.before]+' → '+phases[q.after]+' | '+(['—','entry','exit'][q.event]||'—'))].join('\n');
  }
 }catch(e){$('traceStatus').textContent='Pair history unavailable / stale';$('pairStates').replaceChildren()}
 finally{clearTimeout(timer)}
}
function invalid(reason){if(active){trials.push({expected:active.expected,result:reason});active=null;$('trial').textContent=reason;showTrials()}}
function showTrials(){$('history').textContent=trials.slice(-30).map(t=>JSON.stringify(t)).join('\n')}
function controls(){$('start').disabled=!live||!!active||!last||last.mask!==3||last.phase!==1||!last.valid1||!last.valid2||last.zone1!==1||last.zone2!==1;$('end').disabled=!live||!active}
function stale(){live=false;$('status').textContent='STALE / offline';$('status').className='bad';for(const k of ['s1','s2','phase','entries','exits','invalid','timing','rfid'])$(k).textContent='—';$('bar1').style.width='0';$('bar2').style.width='0';invalid('invalidated: telemetry gap');controls()}
function paint(){const cv=$('graph'),g=cv.getContext('2d'),w=cv.width,h=cv.height;g.clearRect(0,0,w,h);const view=samples.slice(-120);if(!view.length)return;const max=Math.max(1200,...view.map(s=>Math.max(s.valid1?s.s1:0,s.valid2?s.s2:0,s.enter,s.clear)));const y=v=>h-22-v/max*(h-36);g.font='13px system-ui';for(const v of [0,Math.round(max/2),max]){g.fillStyle='#aebccc';g.fillText(v+' mm',4,y(v)-3);g.strokeStyle='#354353';g.beginPath();g.moveTo(64,y(v));g.lineTo(w,y(v));g.stroke()}for(const v of [last.enter,last.clear]){g.strokeStyle='#ba9b64';g.setLineDash([5,5]);g.beginPath();g.moveTo(64,y(v));g.lineTo(w,y(v));g.stroke()}g.setLineDash([]);for(const i of [1,2]){g.strokeStyle=i===1?'#62aaf4':'#75daa4';g.lineWidth=2;g.beginPath();let pen=false;view.forEach((s,j)=>{if(!s['valid'+i]||(j&&s.uptime-view[j-1].uptime>700)){pen=false;if(!s['valid'+i])return}const x=64+j*(w-70)/Math.max(1,view.length-1),yy=y(s['s'+i]);if(pen)g.lineTo(x,yy);else g.moveTo(x,yy);pen=true});g.stroke()}}
function accept(s){if(!Number.isFinite(s.uptime)||s.phase<0||s.phase>4||s.zone1>2||s.zone2>2)throw Error('frame');if(last&&(s.uptime<last.uptime||s.entries<last.entries||s.exits<last.exits||s.invalid<last.invalid||s.mask!==last.mask||s.boot!==last.boot)){invalid('invalidated: reset');samples=[];last=null}if(last&&s.uptime===last.uptime){if(performance.now()-lastSeen>1500)stale();return}last=s;lastSeen=performance.now();live=true;$('status').textContent='LIVE · Wi-Fi';$('status').className='good';for(const i of [1,2]){const enabled=s.mask&(1<<(i-1));$('s'+i).textContent=!enabled?'Disabled':s['valid'+i]?s['s'+i]+' mm · '+zones[s['zone'+i]]:'Invalid echo';$('bar'+i).style.width=enabled&&s['valid'+i]?Math.min(100,s['s'+i]/20)+'%':'0%'}$('phase').textContent=phases[s.phase];for(const k of ['entries','exits','invalid'])$(k).textContent=s[k];$('timing').textContent=s.gap+' / '+s.skew+' ms';$('rfid').textContent=(s.reader?'Ready':'Probe failed')+' · '+s.taps+' taps · '+s.errors+' errors';samples.push(s);if(samples.length>2400)samples.shift();if(!paused)paint();controls()}
let nextTrace=0;
async function poll(){const ac=new AbortController(),timer=setTimeout(()=>ac.abort(),3500);try{const res=await fetch('/sample',{cache:'no-store',signal:ac.signal});if(!res.ok)throw Error('no sample');accept(await res.json())}catch(e){if(performance.now()-lastSeen>5000)stale();else {$('status').textContent='Retrying telemetry';$('status').className='bad'}}finally{clearTimeout(timer);if(performance.now()>=nextTrace){await pollPairs();nextTrace=performance.now()+2000}setTimeout(poll,350)}}
$('freeze').onclick=()=>{paused=!paused;$('freeze').textContent=paused?'Resume chart':'Pause chart';if(!paused&&last)paint()};
$('start').onclick=()=>{if($('start').disabled)return;active={expected:$('expected').value,start:{...last}};$('trial').textContent='Active: '+active.expected+' — make exactly one movement.';controls()};
$('end').onclick=()=>{if(!active||!live)return;const e=last.entries-active.start.entries,x=last.exits-active.start.exits,expected=active.expected;const pass=e===Number(expected==='entry')&&x===Number(expected==='exit');const t={expected,entries:e,exits:x,result:pass?'pass':'fail'};trials.push(t);active=null;$('trial').textContent=t.result.toUpperCase()+': '+e+' entry / '+x+' exit';showTrials();controls()};
$('save').onclick=()=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify({source:'wireless-bench snapshots and pair decisions',samples,trials,pairBoot,pairRows,lostPairs},null,2)],{type:'application/json'}));a.download='orfio-wireless-bench-'+Date.now()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)};
poll();
</script></html>
)ORFIOHTML";

void wirelessBenchTask(void*) {
#if ORFIO_GATE_BENCH
    orfio::WifiStation station;
    if (!station.begin("orfio-gate")) {
        Serial.println("Gate bench: Wi-Fi unavailable; USB remains available");
        vTaskDelete(nullptr);
        return;
    }
#endif
    WebServer http(80);
    const unsigned long bootId = esp_random();
    http.on("/", HTTP_GET, [&](){ http.sendHeader("Cache-Control", "no-store"); http.send_P(200, "text/html", benchPage); });
    http.on("/sample", HTTP_GET, [&](){
        char row[320];
        { const std::lock_guard<std::mutex> lock(wirelessSnapshotMutex); std::memcpy(row, wirelessSnapshot, sizeof(row)); }
        unsigned mask, ready, taps, held, errors, s1, valid1, zone1, s2, valid2, zone2, phase, entries, exits, invalid;
        uint64_t up, t1, t2, skew, gap;
        const int n = std::sscanf(row, "ORFIO_BENCH,1,%u,%" SCNu64 ",%u,%u,%u,%u,%u,%u,%u,%" SCNu64 ",%u,%u,%u,%" SCNu64 ",%" SCNu64 ",%" SCNu64 ",%u,%u,%u,%u",
            &mask,&up,&ready,&taps,&held,&errors,&s1,&valid1,&zone1,&t1,&s2,&valid2,&zone2,&t2,&skew,&gap,&phase,&entries,&exits,&invalid);
        http.sendHeader("Cache-Control", "no-store");
        if (n != 20 || uptimeMs() - up > 1500) { http.send(503, "text/plain", "No fresh sample"); return; }
        char json[640];
        const int len = std::snprintf(json,sizeof(json),
            "{\"boot\":%lu,\"mask\":%u,\"uptime\":%" PRIu64 ",\"reader\":%u,\"taps\":%u,\"held\":%u,\"errors\":%u,\"s1\":%u,\"valid1\":%u,\"zone1\":%u,\"time1\":%" PRIu64 ",\"s2\":%u,\"valid2\":%u,\"zone2\":%u,\"time2\":%" PRIu64 ",\"skew\":%" PRIu64 ",\"gap\":%" PRIu64 ",\"phase\":%u,\"entries\":%u,\"exits\":%u,\"invalid\":%u,\"enter\":%u,\"clear\":%u}",
            bootId,mask,up,ready,taps,held,errors,s1,valid1,zone1,t1,s2,valid2,zone2,t2,skew,gap,phase,entries,exits,invalid,unsigned(ORFIO_PASSAGE_ENTER_MM),unsigned(ORFIO_PASSAGE_CLEAR_MM));
        if(len <= 0 || size_t(len) >= sizeof(json)) {http.send(500,"text/plain","Sample too large");return;}
        http.send(200,"application/json",json);
    });
    http.on("/trace", HTTP_GET, [&](){
        PairTrace rows[traceBatch];
        unsigned count = 0;
        {
            const std::lock_guard<std::mutex> lock(traceMutex);
            count = std::min<unsigned>(traceSequence, traceBatch);
            for (unsigned i = 0; i < count; ++i)
                rows[i] = pairTrace[(traceSequence - count + i) % traceCapacity];
        }
        String json;
        if (!json.reserve(9000)) { http.send(503, "text/plain", "Trace memory unavailable"); return; }
        char item[360];
        std::snprintf(item, sizeof(item), "{\"boot\":%lu,\"rows\":[", bootId);
        json += item;
        for (unsigned i = 0; i < count; ++i) {
            const auto& p = rows[i];
            const int n = std::snprintf(item, sizeof(item),
                "%s{\"seq\":%" PRIu32 ",\"t1\":%" PRIu64 ",\"t2\":%" PRIu64 ",\"gap\":%" PRIu64 ",\"mm1\":%u,\"mm2\":%u,\"z1\":%u,\"z2\":%u,\"before\":%u,\"after\":%u,\"event\":%u,\"coherent\":%s}",
                i ? "," : "", p.seq, p.t1, p.t2, p.gap, p.mm1, p.mm2, p.zone1, p.zone2, p.before, p.after, p.event, p.coherent ? "true" : "false");
            if (n <= 0 || size_t(n) >= sizeof(item)) { http.send(500,"text/plain","Trace item too large"); return; }
            json += item;
        }
        json += "]}";
        http.sendHeader("Cache-Control", "no-store");
        http.send(200, "application/json", json);
    });
    http.onNotFound([&](){http.send(404,"text/plain","Not found");});
    bool serving = false;
#if ORFIO_BENCH_OTA
    bool otaActive = false;
    const bool otaAllowed = std::strlen(ORFIO_BENCH_OTA_PASSWORD) >= 16 &&
        orfio::WifiStation::distinctPassword(ORFIO_BENCH_OTA_PASSWORD);
    if (otaAllowed) {
        ArduinoOTA.setPassword(ORFIO_BENCH_OTA_PASSWORD);
        ArduinoOTA.setMdnsEnabled(false);
        ArduinoOTA.setHostname("orfio-gate");
    } else Serial.println("Gate bench: OTA disabled (separate password of at least 16 characters required)");
#endif
    for (;;) {
#if ORFIO_GATE_BENCH
        station.tick(uptimeMs());
#endif
        if (WiFi.status() == WL_CONNECTED) {
            if (!serving) {
                http.begin();
                if (MDNS.begin("orfio-gate")) {
                    MDNS.addService("http", "tcp", 80);
                    Serial.println("Gate wireless bench: http://orfio-gate.local");
                }
                serving = true;
                Serial.print("Gate wireless bench: http://");
                Serial.println(WiFi.localIP());
            }
            http.handleClient();
#if ORFIO_BENCH_OTA
            if (otaAllowed) {
                if (!otaActive) { ArduinoOTA.begin(); otaActive = true; Serial.println("Gate bench: OTA ready"); }
                ArduinoOTA.handle();
            }
#endif
        } else {
            if (serving) { http.stop(); MDNS.end(); serving = false; }
#if ORFIO_BENCH_OTA
            if (otaActive) { ArduinoOTA.end(); otaActive = false; }
#endif
        }
        vTaskDelay(pdMS_TO_TICKS(10));
    }
}
#endif

#if ORFIO_GATE_BENCH || ORFIO_BENCH_WIFI
void reportBench() {
    static uint64_t nextReport = 0;
    const uint64_t now = uptimeMs();
    if (now < nextReport) return;
    nextReport = now + 250;
    char row[320];
    const int length = bench.format(row, sizeof(row), sensorMask, now, readerReady);
    if (length <= 0 || static_cast<size_t>(length) >= sizeof(row)) return;
#if ORFIO_BENCH_WIFI
    { const std::lock_guard<std::mutex> lock(wirelessSnapshotMutex); std::memcpy(wirelessSnapshot, row, static_cast<size_t>(length) + 1); }
#endif
#if ORFIO_GATE_BENCH
    if (Serial.availableForWrite() >= length) {
        Serial.write(reinterpret_cast<const uint8_t*>(row), static_cast<size_t>(length));
    }
#endif
}
#endif

bool wifiUp() {
    return WiFi.status() == WL_CONNECTED;
}

class GateSocket : public WiFiClient {
public:
    using WiFiClient::write;

    void limitWrites(uint64_t deadline, uint32_t epoch) {
        deadline_ = deadline;
        epoch_ = epoch;
    }

    size_t write(const uint8_t* bytes, size_t size) override {
        if (deadline_ == 0) return WiFiClient::write(bytes, size);
        const int socket = fd();
        if (socket < 0 || !wifiUp() || wifiEpoch.load() != epoch_ || uptimeMs() >= deadline_) return 0;
        // The Arduino WiFiClient implementation retries writes internally. A publish
        // must instead stop when it cannot make progress within this Gate session.
        const auto sent = ::send(socket, bytes, size, MSG_DONTWAIT);
        return sent > 0 ? static_cast<size_t>(sent) : 0;
    }

private:
    uint64_t deadline_ = 0;
    uint32_t epoch_ = 0;
};

uint64_t scanSession() {
    const std::lock_guard<std::mutex> lock(deliveryMutex);
    return wifiUp() && wifiEpoch.load() == mqttEpoch ? delivery.session() : 0;
}

// Sample at most one sensor per iteration, with an echo timeout and quiet interval.
// Keep both RFID and passage offers on the Arduino loop to preserve observation order.
void tickDirection() {
    static orfio::DirectionMachine machine(ORFIO_PASSAGE_STABLE_PAIRS, ORFIO_PASSAGE_TIMEOUT_MS,
                                           ORFIO_PAIR_MAX_GAP_MS);
    static orfio::Zone zones[2] = {orfio::Zone::unknown, orfio::Zone::unknown};
    static const int trigger[2] = {ORFIO_S1_TRIG, ORFIO_S2_TRIG};
    static const int echo[2] = {ORFIO_S1_ECHO, ORFIO_S2_ECHO};
    static uint64_t nextPing = 0;
    static uint64_t firstAt = 0;
    static uint64_t firstSession = 0;
    static unsigned index = sensorMask == 2 ? 1 : 0;
    static unsigned entries = 0;
    static unsigned exits = 0;
    static unsigned invalidPairs = 0;
    static uint64_t reportAt = 0;
    const auto now = uptimeMs();
    if (!sensorMask || now < nextPing) return;
    const auto before = scanSession();
    digitalWrite(trigger[index], LOW);
    delayMicroseconds(2);
    digitalWrite(trigger[index], HIGH);
    delayMicroseconds(10);
    digitalWrite(trigger[index], LOW);
    const unsigned long duration = pulseIn(echo[index], HIGH, echoTimeoutUs);
    const auto after = scanSession();
    const auto finished = uptimeMs();
    // Schedule from completion, not start, so a delayed echo cannot reduce quiet time.
    nextPing = finished + pingSpacingMs;
    const unsigned mm = static_cast<unsigned>(duration * 343UL / 2000UL);
    zones[index] = orfio::classifyDistance(mm, zones[index], ORFIO_PASSAGE_ENTER_MM, ORFIO_PASSAGE_CLEAR_MM);
#if ORFIO_GATE_BENCH || ORFIO_BENCH_WIFI
    auto& sensor = bench.sensors[index];
    sensor.distance = mm;
    sensor.valid = mm >= 20 && mm <= 4000;
    sensor.zone = zones[index];
    sensor.sampledAt = finished;
#endif
    if (sensorMask != 3) return;
    if (index == 0) {
        firstAt = finished;
        firstSession = before == after ? before : 0;
    } else {
        orfio::Passage passage;
        const bool coherent = finished - firstAt <= maxPairSkewMs;
#if ORFIO_GATE_BENCH || ORFIO_BENCH_WIFI
        bench.pairSkew = finished - firstAt;
        bench.pairGap = bench.lastPairAt == 0 ? 0 : finished - bench.lastPairAt;
        bench.lastPairAt = finished;
#endif
        const uint64_t session = firstSession == before && before == after ? after : 0;
        if (!coherent || zones[0] == orfio::Zone::unknown || zones[1] == orfio::Zone::unknown) ++invalidPairs;
#if ORFIO_BENCH_WIFI
        const auto traceBefore = machine.state();
#endif
        const bool completed = machine.observe(coherent ? zones[0] : orfio::Zone::unknown,
                            coherent ? zones[1] : orfio::Zone::unknown,
                            finished, session, passage);
#if ORFIO_BENCH_WIFI
        PairTrace trace;
        trace.t1 = firstAt;
        trace.t2 = finished;
        trace.gap = bench.pairGap;
        trace.mm1 = bench.sensors[0].distance;
        trace.mm2 = bench.sensors[1].distance;
        trace.zone1 = coherent ? static_cast<unsigned>(zones[0]) : 0;
        trace.zone2 = coherent ? static_cast<unsigned>(zones[1]) : 0;
        trace.before = static_cast<unsigned>(traceBefore);
        trace.after = static_cast<unsigned>(machine.state());
        trace.event = completed ? (passage.direction == orfio::Direction::entry ? 1 : 2) : 0;
        trace.coherent = coherent;
        recordPair(trace);
#endif
        if (completed) {
            if (passage.direction == orfio::Direction::entry) ++entries;
            else ++exits;
            const std::lock_guard<std::mutex> lock(deliveryMutex);
            if (!wifiUp() || wifiEpoch.load() != mqttEpoch) passage.session = 0;
            delivery.offer(passage, uptimeMs());
        }
        if (!coherent) {
            zones[0] = orfio::Zone::unknown;
            zones[1] = orfio::Zone::unknown;
        }
    }
#if ORFIO_GATE_BENCH || ORFIO_BENCH_WIFI
    bench.phase = static_cast<unsigned>(machine.state());
    bench.entries = entries;
    bench.exits = exits;
    bench.invalidPairs = invalidPairs;
#endif
    index = 1U - index;
    // Local observation diagnostics also work with networking disabled.
    if (finished >= reportAt) {
        Serial.printf("Gate local passages: entry=%u exit=%u invalidPairs=%u\n", entries, exits, invalidPairs);
        reportAt = finished + 5000;
    }
}

bool configValid() {
    return orfio::validDeviceId(ORFIO_DEVICE_ID) &&
           orfio::WifiStation::configured() &&
           ORFIO_MQTT_USER[0] != '\0' && ORFIO_MQTT_PASSWORD[0] != '\0';
}

class Network {
public:
    bool begin() {
        WiFi.onEvent([](arduino_event_id_t) { ++wifiEpoch; }, ARDUINO_EVENT_WIFI_STA_DISCONNECTED);
        if (!station_.begin("orfio-gate")) return false;

        std::array<uint8_t, 16> nonce{};
        esp_fill_random(nonce.data(), nonce.size());
        {
            const std::lock_guard<std::mutex> lock(deliveryMutex);
            if (!delivery.begin(ORFIO_DEVICE_ID, nonce, firmwareVersion, bootUptime)) return false;
        }

        uint8_t mac[6]{};
        WiFi.macAddress(mac);
        std::snprintf(clientId_, sizeof(clientId_), "orfio%02X%02X%02X%02X%02X%02X",
                      mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
        mqtt_.setOptions(10, true, mqttControlTimeoutMs);
        return true;
    }

    void tick() {
        const uint64_t now = uptimeMs();
        station_.tick(now);
        if (!wifiUp()) {
            if (brokerUp_) closeBroker(now);
            return;
        }

        const auto epoch = wifiEpoch.load();
        if (brokerUp_ && epoch != linkEpoch_) closeBroker(now);
        if (!brokerUp_) {
            if (now >= nextBroker_) connectBroker(epoch);
            return;
        }

        mqtt_.setTimeout(mqttControlTimeoutMs);
        if (!mqtt_.loop() || !sameLink()) {
            closeBroker(uptimeMs());
            return;
        }

        orfio::Publication publication;
        bool pending;
        {
            const std::lock_guard<std::mutex> lock(deliveryMutex);
            pending = delivery.next(uptimeMs(), publication);
        }
        // Boot and fresh observations take priority over diagnostic traffic.
        if (!pending) {
            if (ORFIO_ENABLE_STATUS && status_.due(uptimeMs()) && !publishStatus())
                closeBroker(uptimeMs());
            return;
        }

        // The socket and MQTT client are owned by this task. A WIFI disconnect
        // observed during a poll or publish invalidates the link generation.
        const auto result = publish(publication);
        const uint64_t finished = uptimeMs();
        if (result == orfio::PublishResult::disconnected || !sameLink()) {
            // Preserve a confirmed boot PUBACK even when Wi-Fi drops immediately afterwards.
            if (result == orfio::PublishResult::acknowledged) {
                const std::lock_guard<std::mutex> lock(deliveryMutex);
                delivery.finish(result, finished);
            }
            closeBroker(finished);
            return;
        }
        {
            const std::lock_guard<std::mutex> lock(deliveryMutex);
            delivery.finish(result, finished);
        }
    }

private:
    bool sameLink() const {
        return wifiUp() && wifiEpoch.load() == linkEpoch_;
    }

    void connectBroker(uint32_t epoch) {
        if (!station_.brokerAddress(brokerAddress)) {
            nextBroker_ = uptimeMs() + 5000;
            return;
        }
        mqtt_.begin(brokerAddress, ORFIO_MQTT_PORT, socket_);
        std::array<uint8_t, 8> nonce{};
        if (ORFIO_ENABLE_STATUS || ORFIO_ENABLE_GATE_SESSION) esp_fill_random(nonce.data(), nonce.size());
        if (ORFIO_ENABLE_STATUS) {
            if (!status_.begin(ORFIO_DEVICE_ID, nonce)) { closeBroker(uptimeMs()); return; }
            mqtt_.setWill(orfio::status::gateTopic, status_.will(), false, 1);
        }
        if (!socket_.connect(brokerAddress, ORFIO_MQTT_PORT, connectTimeoutMs) ||
            !mqtt_.connect(clientId_, ORFIO_MQTT_USER, ORFIO_MQTT_PASSWORD, true) ||
            !wifiUp() || wifiEpoch.load() != epoch) {
            closeBroker(uptimeMs());
            return;
        }

        brokerUp_ = true;
        brokerBackoff_.reset();
        linkEpoch_ = epoch;
        // Publish the new session observation before admitting new scans/events.
        // This does not imply delivery order across different MQTT topics.
        if (ORFIO_ENABLE_STATUS) {
            status_.connected(uptimeMs());
            if (!publishStatus()) { closeBroker(uptimeMs()); return; }
        }
        bool admitted = true;
        {
            const std::lock_guard<std::mutex> lock(deliveryMutex);
            mqttEpoch = epoch;
            if (ORFIO_ENABLE_GATE_SESSION) admitted = delivery.connected(nonce, uptimeMs());
            else delivery.connected();
        }
        if (!admitted) closeBroker(uptimeMs());
    }

    bool publishStatus() {
        orfio::status::Frame frame{};
        const auto now = uptimeMs();
        if (!sameLink() || !status_.heartbeat(now, frame)) return false;
        mqtt_.setTimeout(mqttControlTimeoutMs);
        socket_.limitWrites(now + mqttControlTimeoutMs, linkEpoch_);
        const bool ack = mqtt_.publish(orfio::status::gateTopic, frame.data(), false, 1);
        socket_.limitWrites(0, 0);
        return ack && sameLink();
    }

    orfio::PublishResult publish(const orfio::Publication& publication) {
        if (!sameLink()) return orfio::PublishResult::disconnected;
        const int fd = socket_.fd();
        if (fd < 0 || fd >= LWIP_SELECT_MAXNFDS) return orfio::PublishResult::disconnected;
        fd_set writeSet;
        FD_ZERO(&writeSet);
        FD_SET(fd, &writeSet);
        timeval immediate{};
        const int writable = ::select(fd + 1, nullptr, &writeSet, nullptr, &immediate);
        if (writable < 0) return orfio::PublishResult::disconnected;
        if (writable == 0) return orfio::PublishResult::retryable; // No MQTT bytes attempted.

        const auto now = uptimeMs();
        auto timeout = publication.timeoutMs;
        if (publication.deadlineMs != 0) {
            if (now >= publication.deadlineMs) return orfio::PublishResult::expired;
            timeout = static_cast<unsigned>(std::min<uint64_t>(timeout, publication.deadlineMs - now));
        }
        mqtt_.setTimeout(static_cast<int>(timeout));
        socket_.limitWrites(now + timeout, linkEpoch_);
        const bool acknowledged = mqtt_.publish(orfio::gateTopic, publication.frame.bytes.data(),
                                                static_cast<int>(publication.frame.length), false, 1);
        socket_.limitWrites(0, 0);
        // arduino-mqtt 2.5.3 closes the session on a failed publish.
        return acknowledged ? orfio::PublishResult::acknowledged : orfio::PublishResult::disconnected;
    }

    void closeBroker(uint64_t now) {
        {
            const std::lock_guard<std::mutex> lock(deliveryMutex);
            delivery.disconnected();
        }
        // Abort the TCP stream without sending more MQTT bytes on a failed link.
        // MQTTClient::connected() checks this socket before reusing its session.
        socket_.stop();
        status_.close();
        brokerUp_ = false;
        nextBroker_ = now + brokerBackoff_.nextDelay(esp_random());
    }

    GateSocket socket_;
    MQTTClient mqtt_{512};
    orfio::status::Publisher status_;
    orfio::WifiStation station_;
    orfio::Backoff brokerBackoff_;
    char clientId_[18]{};
    uint32_t linkEpoch_ = 0;
    uint64_t nextBroker_ = 0;
    bool brokerUp_ = false;
};

void networkTask(void*) {
    Network network;
    if (!network.begin()) {
        Serial.println("Gate: network initialization failed");
        vTaskDelete(nullptr);
        return;
    }
    uint64_t reportAt = 0;
    uint64_t lastTotal = 0;
    for (;;) {
        network.tick();
        const uint64_t now = uptimeMs();
        if (now >= reportAt) {
            orfio::DropCounts drops;
            {
                const std::lock_guard<std::mutex> lock(deliveryMutex);
                drops = delivery.drops();
            }
            const uint64_t total = static_cast<uint64_t>(drops.offline) + drops.expired + drops.full + drops.failed;
            if (total != lastTotal) {
                Serial.printf("Gate observation drops: offline=%u expired=%u overflow=%u failed=%u passageLost=%u\n",
                              drops.offline, drops.expired, drops.full, drops.failed, drops.passageLost);
                lastTotal = total;
            }
            reportAt = now + 5000;
        }
        vTaskDelay(pdMS_TO_TICKS(10));
    }
}

} // namespace

void setup() {
    bootUptime = uptimeMs();
#if ORFIO_GATE_BENCH || ORFIO_BENCH_WIFI
    Serial.setTxBufferSize(512);
#endif
    Serial.begin(115200);
    if (sensorMask & 1) {
        pinMode(ORFIO_S1_TRIG, OUTPUT);
        digitalWrite(ORFIO_S1_TRIG, LOW);
        pinMode(ORFIO_S1_ECHO, INPUT);
    }
    if (sensorMask & 2) {
        pinMode(ORFIO_S2_TRIG, OUTPUT);
        digitalWrite(ORFIO_S2_TRIG, LOW);
        pinMode(ORFIO_S2_ECHO, INPUT);
    }
    readerReady = reader.begin();
    Serial.println(readerReady ? "Gate: RFID reader initialized" : "Gate: RFID reader probe failed at startup");
#if ORFIO_GATE_BENCH || ORFIO_BENCH_WIFI
    if (!readerReady) ++bench.readErrors;
#endif
#if ORFIO_GATE_BENCH
    Serial.println("Gate: bench mode, MQTT disabled");
#else
    if (!configValid()) {
        Serial.println("Gate: MQTT disabled. Set the ignored local configuration.");
    } else if (xTaskCreate(networkTask, "gate-mqtt", 6144, nullptr, 1, nullptr) != pdPASS) {
        Serial.println("Gate: could not start network task");
    }
#endif
#if ORFIO_BENCH_WIFI
    if (xTaskCreate(wirelessBenchTask, "gate-bench-wifi", 8192, nullptr, 1, nullptr) != pdPASS) {
        Serial.println("Gate: wireless diagnostics task unavailable");
    }
#endif
}

void loop() {
    static uint64_t nextPoll = 0;
    const uint64_t now = uptimeMs();
    if (now >= nextPoll) {
        nextPoll = now + readerPollMs;
        if (!readerReady) {
            readerReady = reader.begin();
            if (!readerReady) {
                nextPoll = now + 1000;
#if ORFIO_GATE_BENCH || ORFIO_BENCH_WIFI
                ++bench.readErrors;
#endif
            }
        } else {
            const uint64_t before = scanSession();
            const orfio::Reading reading = reader.poll(now);
            const uint64_t capturedAt = uptimeMs();
            const uint64_t after = scanSession();
            orfio::Scan scan;
            const bool scanned = presence.observe(reading, capturedAt, before == after ? before : 0, scan);
#if ORFIO_GATE_BENCH || ORFIO_BENCH_WIFI
            if (scanned) ++bench.taps;
            else if (presence.isHeldCard(reading)) ++bench.heldPolls;
            else if (reading.kind == orfio::ReadingKind::failed) ++bench.readErrors;
#endif
            if (scanned) {
                const std::lock_guard<std::mutex> lock(deliveryMutex);
                if (!wifiUp() || wifiEpoch.load() != mqttEpoch) scan.session = 0;
                delivery.offer(scan, uptimeMs());
            }
        }
    }
    tickDirection();
#if ORFIO_GATE_BENCH || ORFIO_BENCH_WIFI
    reportBench();
#endif
    vTaskDelay(1);
}
