#pragma once
#include <Arduino.h>
#include <WiFi.h>
#include <WebServer.h>
#include <ESPmDNS.h>
#include <ArduinoOTA.h>
#include <Preferences.h>
#include <driver/rmt.h>
#include <cstring>

#ifndef ORFIO_BENCH_OTA
#define ORFIO_BENCH_OTA 0
#endif
#ifndef ORFIO_BENCH_OTA_PASSWORD
#define ORFIO_BENCH_OTA_PASSWORD ""
#endif

namespace hallbench {
constexpr auto pin = GPIO_NUM_18;
constexpr auto channel = RMT_CHANNEL_0;
constexpr int minUs = 1000, maxUs = 2000;
constexpr int periodUs = 20000, frames = 60;
constexpr uint32_t holdMs = frames * periodUs / 1000;
int pulse = 1500;
int onPulse = 0, offPulse = 0;
bool active = false, serving = false, uploading = false, moved = false;
bool driverReady = false, storeReady = false, networkAllowed = false;
uint32_t started = 0;
WebServer http(80);
Preferences settings;

bool validPulse(int us) { return us >= minUs && us <= maxUs; }

void stop() {
    if (driverReady && active && rmt_tx_stop(channel) != ESP_OK) driverReady = false;
    active = false;
}

bool move(int us) {
    if (!driverReady || active || uploading || !validPulse(us)) return false;
    // One complete train fits in RMT memory, including the zero terminator.
    // Output returns low even if HTTP or the processor stalls.
    rmt_item32_t items[frames + 1]{};
    for (int i = 0; i < frames; ++i) {
        items[i].level0 = 1;
        items[i].duration0 = us;
        items[i].duration1 = periodUs - us;
    }
    if (rmt_fill_tx_items(channel, items, frames + 1, 0) != ESP_OK ||
        rmt_tx_start(channel, true) != ESP_OK) return false;
    Serial.printf("Hall pulse train: %d us, %d frames\n", us, frames);
    pulse = us;
    moved = false;
    started = millis();
    active = true;
    return true;
}

void expire() {
    if (active && millis() - started >= holdMs) { active = false; moved = true; Serial.println("Hall pulse train elapsed"); }
}

bool authorized() {
    if (http.authenticate("orfio", ORFIO_BENCH_OTA_PASSWORD)) return true;
    http.requestAuthentication(DIGEST_AUTH, "Orfio Hall");
    return false;
}

const char page[] PROGMEM = R"HTML(<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Orfio Hall Bench</title><style>
*{box-sizing:border-box}body{font:16px system-ui;background:#101821;color:#e9eff5;margin:24px auto;padding:0 16px;max-width:700px}section{background:#1b2836;padding:20px;border-radius:12px;margin:16px 0}button,input{font:inherit;padding:12px;margin:5px;color:inherit;background:#294157;border:1px solid #54728d;border-radius:8px}input[type=range]{width:95%}small{color:#aebccc}output{font-size:28px;font-weight:bold}svg{width:100%;height:170px}button:disabled{opacity:.5}
</style></head><body><h1>Orfio Hall Bench</h1><small>Lighting switch servo calibration · GPIO18 · 50 Hz</small><section><div id="status" role="status">Connecting...</div><p id="result" role="status">No movement requested yet.</p><svg viewBox="0 0 240 160"><rect x="72" y="82" width="96" height="58" rx="8" fill="#28699b"/><circle cx="120" cy="88" r="18" fill="#a9bac8"/><g id="horn" transform="rotate(0 120 88)"><rect x="114" y="20" width="12" height="69" rx="5" fill="#d8e5ed"/></g></svg><p>Last accepted command: <output id="actual">--</output> µs</p><label for="range">Calibration pulse</label><input id="range" type="range" min="1000" max="2000" step="50" value="1500"><p>Selected: <span id="chosen">1500</span> µs</p><button id="apply">Move</button><button id="center">Center</button><button id="minus">−50 µs</button><button id="plus">+50 µs</button><button id="stop">Stop PWM</button><p>Saved positions in µs: ON <span id="on">—</span> · OFF <span id="off">—</span></p><button id="saveOn">Save last move as ON</button><button id="saveOff">Save last move as OFF</button><button id="lightOn" disabled>Move to saved ON position</button><button id="lightOff" disabled>Move to saved OFF position</button><p><small>The diagram shows the command. Start at 1500 µs with the linkage clear. Step outward and save only positions you have checked physically.</small></p></section><script>
const $=id=>document.getElementById(id), range=$('range');
range.oninput=()=>{$('chosen').textContent=range.value;range.setAttribute('aria-valuetext',range.value+' microseconds')};range.oninput();
let busy=false, sending=false, state=null, timer;
function controls(){const locked=sending||!state||state.active;for(const id of ['apply','center','minus','plus','saveOn','saveOff'])$(id).disabled=locked;$('lightOn').disabled=locked||!state?.on||!state?.off;$('lightOff').disabled=$('lightOn').disabled;$('stop').disabled=sending;}
async function send(path){if(sending)return;sending=true;clearTimeout(timer);controls();$('result').textContent='Sending command…';try{while(busy)await new Promise(r=>setTimeout(r,30));const r=await fetch(path,{method:'POST',headers:{'X-Orfio-Bench':'1'},signal:AbortSignal.timeout(4500)});const message=await r.text();if(!r.ok)throw Error('HTTP '+r.status+': '+message);$('result').textContent=message;await poll()}catch(e){$('result').textContent=e.name==='TimeoutError'?'Command outcome unknown. Check the mechanism before trying again.':e.message}finally{sending=false;controls();schedule()}}
function select(n){range.value=n;range.oninput()}
function move(n){select(n);send('/move?us='+range.value)}
$('apply').onclick=()=>move(+range.value);$('center').onclick=()=>move(1500);$('minus').onclick=()=>move(+range.value-50);$('plus').onclick=()=>move(+range.value+50);$('stop').onclick=()=>send('/stop');
$('saveOn').onclick=()=>send('/save?state=on');$('saveOff').onclick=()=>send('/save?state=off');
$('lightOn').onclick=()=>send('/light?state=on');$('lightOff').onclick=()=>send('/light?state=off');
function schedule(){clearTimeout(timer);if(!sending)timer=setTimeout(async()=>{await poll();schedule()},450)}
async function poll(){if(busy)return;busy=true;try{const r=await fetch('/sample',{cache:'no-store',signal:AbortSignal.timeout(4500)});if(!r.ok)throw Error('HTTP '+r.status);const s=await r.json();state=s;$('actual').textContent=s.pulse;$('horn').setAttribute('transform','rotate('+((s.pulse-1500)/5)+' 120 88)');$('status').textContent=s.active?'PWM active':'Connected · PWM off';$('on').textContent=s.on||'—';$('off').textContent=s.off||'—';controls()}catch(e){state=null;$('status').textContent='Disconnected';controls()}finally{busy=false}}
controls();poll().then(schedule);
</script></body></html>)HTML";

void setup() {
    pinMode(pin, OUTPUT);
    digitalWrite(pin, LOW);
    rmt_config_t config = RMT_DEFAULT_CONFIG_TX(pin, channel);
    config.clk_div = 80;
    config.tx_config.loop_en = false;
    config.tx_config.idle_output_en = true;
    config.tx_config.idle_level = RMT_IDLE_LEVEL_LOW;
    static_assert(frames + 1 <= 64, "Servo pulse train must fit in ESP32 RMT memory");
    driverReady = rmt_config(&config) == ESP_OK && rmt_set_source_clk(channel, RMT_BASECLK_APB) == ESP_OK;
    storeReady = settings.begin("orfio-light");
    if (storeReady) {
        onPulse = settings.getUShort("on", 0);
        offPulse = settings.getUShort("off", 0);
        if (!validPulse(onPulse) || onPulse == offPulse) onPulse = 0;
        if (!validPulse(offPulse)) offPulse = 0;
    }
    Serial.println("ORFIO HALL WIRELESS BENCH: c=center, +=step, -=step, x=stop");
    networkAllowed = std::strlen(ORFIO_BENCH_OTA_PASSWORD) >= 16 &&
        orfio::WifiStation::distinctPassword(ORFIO_BENCH_OTA_PASSWORD);
    if (!networkAllowed) return;
    ArduinoOTA.setHostname("orfio-hall");
    ArduinoOTA.setMdnsEnabled(false);
    ArduinoOTA.setPassword(ORFIO_BENCH_OTA_PASSWORD);
    ArduinoOTA.onStart([](){ uploading = true; stop(); });
    ArduinoOTA.onError([](ota_error_t){ stop(); uploading = false; });
    const char* headers[] = {"X-Orfio-Bench"};
    http.collectHeaders(headers, 1);
    http.on("/", HTTP_GET, [](){ if(authorized()) http.send_P(200,"text/html",page); });
    http.on("/sample", HTTP_GET, [](){
        if(!authorized()) return;
        char buf[160];
        snprintf(buf, sizeof(buf), "{\"pulse\":%d,\"active\":%s,\"on\":%d,\"off\":%d}",
                 pulse, active ? "true" : "false", onPulse, offPulse);
        http.sendHeader("Cache-Control","no-store");
        http.send(200,"application/json",buf);
    });
    http.on("/move", HTTP_POST, [](){
        if(!authorized()) return;
        if(http.header("X-Orfio-Bench")!="1") {http.send(403,"text/plain","Missing bench header");return;}
        const String v = http.arg("us");
        if(v.length()!=4){http.send(400,"text/plain","Invalid pulse");return;}
        for(unsigned i=0;i<v.length();++i)if(v[i]<'0'||v[i]>'9'){http.send(400,"text/plain","Invalid pulse");return;}
        const int us=v.toInt();
        if(us<minUs||us>maxUs){http.send(400,"text/plain","Pulse outside calibration range");return;}
        if(!driverReady){http.send(503,"text/plain","PWM driver unavailable");return;}
        if(!move(us)){http.send(409,"text/plain","Movement busy or unavailable");return;}
        http.send(200,"text/plain","Pulse train accepted (1.2 s); check actual movement");
    });
    const auto position = [](bool save) {
        if (!authorized()) return;
        if (http.header("X-Orfio-Bench") != "1") { http.send(403, "text/plain", "Missing bench header"); return; }
        const String state = http.arg("state");
        if (state != "on" && state != "off") { http.send(400, "text/plain", "Choose on or off"); return; }
        const bool on = state == "on";
        int& selected = on ? onPulse : offPulse;
        if (save) {
            if (!storeReady || !moved || active || uploading || pulse == (on ? offPulse : onPulse)) {
                http.send(409, "text/plain", "Complete a move and choose distinct positions before saving");
                return;
            }
            if (!settings.putUShort(on ? "on" : "off", pulse)) {
                http.send(500, "text/plain", "Position could not be saved");
                return;
            }
            selected = pulse;
        } else if (!onPulse || !offPulse || !move(selected)) {
            http.send(409, "text/plain", "Both positions must be saved and the driver idle");
            return;
        }
        http.send(200, "text/plain", save ? "Position saved" : "Move accepted; check the light locally");
    };
    http.on("/save", HTTP_POST, [position](){ position(true); });
    http.on("/light", HTTP_POST, [position](){ position(false); });
    http.on("/stop", HTTP_POST, [](){
        if(!authorized()) return;
        if(http.header("X-Orfio-Bench")!="1"){http.send(403,"text/plain","Missing bench header");return;}
        stop();http.send(200,"text/plain","Stopped");
    });
}
void loop() {
    expire();
    while(Serial.available()){
        const char c=Serial.read();
        if(c=='x')stop();
        else if(c=='c')move(1500);
        else if(c=='+')move(pulse+50);
        else if(c=='-')move(pulse-50);
    }
    if(networkAllowed && WiFi.status()==WL_CONNECTED){
        if(!serving){
            http.begin();
            if(MDNS.begin("orfio-hall"))MDNS.addService("http","tcp",80);
            if (ORFIO_BENCH_OTA) ArduinoOTA.begin();
            serving=true;
            Serial.print("Hall bench: http://");Serial.println(WiFi.localIP());
            Serial.println("Hall bench: http://orfio-hall.local");
        }
        if (ORFIO_BENCH_OTA) ArduinoOTA.handle();
        http.handleClient();
    }else if(serving){
        stop();http.stop();if (ORFIO_BENCH_OTA) ArduinoOTA.end();MDNS.end();serving=false;
    }
    expire();
    delay(1);
}
} // namespace hallbench
