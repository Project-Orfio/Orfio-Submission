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

#include "hall.h"
#include "../../common/status-publisher.h"
#if __has_include("local_config.h")
#include "local_config.h"
#else
#include "local_config.example.h"
#endif

#include "../../common/wifi-station.h"

#ifndef ORFIO_HALL_SERVO_BENCH
#define ORFIO_HALL_SERVO_BENCH 0
#endif
#ifndef ORFIO_HALL_BENCH_ONLY
#define ORFIO_HALL_BENCH_ONLY 0
#endif
#if ORFIO_HALL_SERVO_BENCH
#include "servo_bench.h"
#endif

#ifndef ORFIO_ENABLE_STATUS
#define ORFIO_ENABLE_STATUS 0
#endif

namespace {
using namespace orfio::hall;
constexpr uint32_t ioTimeout = 350;
constexpr uint32_t connectTimeout = 500;
static_assert(ORFIO_MQTT_PORT > 0 && ORFIO_MQTT_PORT <= 65535, "Invalid MQTT port");

uint64_t uptime() { return static_cast<uint64_t>(esp_timer_get_time()) / 1000; }
std::atomic<uint32_t> wifiEpoch{0};
Mailbox mailbox;
UnavailableActuator actuator;
Executor executor{actuator};
Coordinator coordinator{executor, mailbox};

struct Backoff {
    uint32_t delayMs = 500;
    uint64_t next() {
        const uint32_t current = delayMs;
        delayMs = std::min<uint32_t>(delayMs * 2, 15000);
        return uptime() + current + esp_random() % (current / 4 + 1);
    }
    void reset() { delayMs = 500; }
};

class Network {
public:
    bool begin() {
        if (!station_.begin("orfio-hall")) return false;
        mqttEnabled_ = !ORFIO_HALL_BENCH_ONLY && validId(ORFIO_DEVICE_ID) &&
                       validId(ORFIO_ACTUATOR_ID) && ORFIO_MQTT_USER[0] &&
                       ORFIO_MQTT_PASSWORD[0];
        if (!mqttEnabled_) return true;
        WiFi.onEvent([](arduino_event_id_t) {
            ++wifiEpoch;
            mailbox.disconnected();
        }, ARDUINO_EVENT_WIFI_STA_DISCONNECTED);
        std::array<uint8_t, 16> nonce{};
        esp_fill_random(nonce.data(), nonce.size());
        if (!executor.begin(ORFIO_DEVICE_ID, ORFIO_ACTUATOR_ID, nonce, uptime())) return false;
        boot_ = executor.boot();
        uint8_t mac[6]{};
        WiFi.macAddress(mac);
        std::snprintf(clientId_, sizeof(clientId_), "orfio%02X%02X%02X%02X%02X%02X",
                      mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
        return true;
    }

    void tick() {
        const auto now = uptime();
        station_.tick(now);
        if (!mqttEnabled_) return;
        if (WiFi.status() != WL_CONNECTED) {
            if (ready_) close();
            return;
        }
        if (ready_ && !sameLink()) close();
        if (!ready_) {
            if (now >= nextBroker_) connect();
            return;
        }
        const int available = socket_.available();
        if (available < 0 ||
            (available > 0 && lwmqtt_yield(&mqtt_, static_cast<size_t>(available), ioTimeout) != LWMQTT_SUCCESS) ||
            lwmqtt_keep_alive(&mqtt_, ioTimeout) != LWMQTT_SUCCESS || !sameLink()) {
            close();
            return;
        }
        // Move staged commands only after successful MQTT processing. Preserve
        // receipt time so the second bounded buffer cannot extend freshness.
        Command command;
        uint64_t capturedAt = 0;
        if (inbox_.next(uptime(), command, &capturedAt) && sameLink())
            mailbox.offer(session_, command, capturedAt);
        std::string ack;
        if (mailbox.takeAck(session_, ack)) {
            if (!sameLink() || !publish(acksTopic, ack)) close();
            return;
        }
        if (ORFIO_ENABLE_STATUS && status_.due(uptime())) {
            orfio::status::Frame frame{};
            if (!status_.heartbeat(uptime(), frame) || !publish(orfio::status::hallTopic, frame.data())) close();
        }
    }

private:
    bool sameLink() {
        return WiFi.status() == WL_CONNECTED && wifiEpoch.load() == linkEpoch_ && socket_.connected();
    }
    static void setTimer(void* ref, uint32_t timeout) {
        *static_cast<uint64_t*>(ref) = uptime() + timeout;
    }
    static int32_t getTimer(void* ref) {
        const int64_t remaining = static_cast<int64_t>(*static_cast<uint64_t*>(ref)) -
                                  static_cast<int64_t>(uptime());
        return remaining > INT32_MAX ? INT32_MAX : remaining < INT32_MIN ? INT32_MIN :
               static_cast<int32_t>(remaining);
    }
    // Bounded socket I/O; avoid WiFiClient's internal write retries.
    lwmqtt_err_t transfer(uint8_t* readBuf, const uint8_t* writeBuf, size_t length,
                          size_t* count, uint32_t timeout) {
        *count = 0;
        const int fd = socket_.fd();
        if (fd < 0 || fd >= LWIP_SELECT_MAXNFDS || !sameLink())
            return LWMQTT_NETWORK_FAILED_READ;
        fd_set set;
        FD_ZERO(&set);
        FD_SET(fd, &set);
        timeval wait{};
        wait.tv_sec = timeout / 1000;
        wait.tv_usec = (timeout % 1000) * 1000;
        const int selected = ::select(fd + 1, readBuf ? &set : nullptr,
                                      writeBuf ? &set : nullptr, nullptr, &wait);
        if (!sameLink() || selected < 0)
            return readBuf ? LWMQTT_NETWORK_FAILED_READ : LWMQTT_NETWORK_FAILED_WRITE;
        if (!selected) return LWMQTT_NETWORK_TIMEOUT;
        const auto n = readBuf ? ::recv(fd, readBuf, length, MSG_DONTWAIT) :
                                 ::send(fd, writeBuf, length, MSG_DONTWAIT);
        if (n <= 0) return readBuf ? LWMQTT_NETWORK_FAILED_READ : LWMQTT_NETWORK_FAILED_WRITE;
        *count = static_cast<size_t>(n);
        return LWMQTT_SUCCESS;
    }
    static lwmqtt_err_t read(void* ref, uint8_t* buf, size_t len, size_t* count, uint32_t timeout) {
        return static_cast<Network*>(ref)->transfer(buf, nullptr, len, count, timeout);
    }
    static lwmqtt_err_t write(void* ref, uint8_t* buf, size_t len, size_t* count, uint32_t timeout) {
        return static_cast<Network*>(ref)->transfer(nullptr, buf, len, count, timeout);
    }
    static void message(lwmqtt_client_t*, void* ref, lwmqtt_string_t topic, lwmqtt_message_t msg) {
        auto& self = *static_cast<Network*>(ref);
        if (!self.sameLink() ||
            topic.len != sizeof(commandsTopic) - 1 ||
            std::memcmp(topic.data, commandsTopic, topic.len) != 0) return;
        self.inbox_.receive(reinterpret_cast<const char*>(msg.payload), msg.payload_len,
                            msg.retained, msg.qos == LWMQTT_QOS1, uptime());
    }
    bool publish(const char* topic, const std::string& frame) {
        if (!sameLink() || frame.size() > maxFrame) return false;
        lwmqtt_message_t msg = lwmqtt_default_message;
        msg.qos = LWMQTT_QOS1;
        msg.payload = reinterpret_cast<uint8_t*>(const_cast<char*>(frame.data()));
        msg.payload_len = frame.size();
        return lwmqtt_publish(&mqtt_, nullptr, lwmqtt_string(topic), msg, ioTimeout) == LWMQTT_SUCCESS &&
               sameLink();
    }
    void connect() {
        linkEpoch_ = wifiEpoch.load();
        if (!station_.brokerAddress(broker_) ||
            !socket_.connect(broker_, ORFIO_MQTT_PORT, connectTimeout) || !sameLink()) {
            close();
            return;
        }
        lwmqtt_init(&mqtt_, tx_, sizeof(tx_), rx_, sizeof(rx_));
        lwmqtt_set_network(&mqtt_, this, read, write);
        lwmqtt_set_timers(&mqtt_, &keepAliveTimer_, &commandTimer_, setTimer, getTimer);
        lwmqtt_set_callback(&mqtt_, this, message);
        lwmqtt_connect_options_t options = lwmqtt_default_connect_options;
        options.client_id = lwmqtt_string(clientId_);
        options.username = lwmqtt_string(ORFIO_MQTT_USER);
        options.password = lwmqtt_string(ORFIO_MQTT_PASSWORD);
        options.keep_alive = 10;
        lwmqtt_will_t will = lwmqtt_default_will;
        if (ORFIO_ENABLE_STATUS) {
            std::array<uint8_t, 8> nonce{};
            esp_fill_random(nonce.data(), nonce.size());
            if (!status_.begin(ORFIO_DEVICE_ID, nonce)) { close(); return; }
            will.topic = lwmqtt_string(orfio::status::hallTopic);
            will.payload = lwmqtt_string(status_.will());
            will.qos = LWMQTT_QOS1;
            will.retained = false;
        }
        if (lwmqtt_connect(&mqtt_, &options, ORFIO_ENABLE_STATUS ? &will : nullptr, ioTimeout) != LWMQTT_SUCCESS ||
            options.session_present || !sameLink()) {
            close();
            return;
        }
        if (!bootSent_) {
            if (!publish(eventsTopic, boot_)) { close(); return; }
            bootSent_ = true;
        }
        auto topic = lwmqtt_string(commandsTopic);
        auto qos = LWMQTT_QOS1;
        // MQTT 3.1.1 allows PUBLISH before SUBACK. The library can invoke our
        // callback and PUBACK while subscribe is waiting. Stage these messages
        // without releasing them to the actuator owner until subscribe succeeds.
        // The pinned API does not expose granted QoS; reject non-QoS1 delivery.
        inbox_.beginSubscription();
        if (lwmqtt_subscribe(&mqtt_, 1, &topic, &qos, ioTimeout) != LWMQTT_SUCCESS || !sameLink()) {
            close();
            return;
        }
        inbox_.subscriptionAccepted();
        session_ = mailbox.connected();
        if (!sameLink()) { close(); return; }
        ready_ = true;
        if (ORFIO_ENABLE_STATUS) status_.connected(uptime());
        brokerBackoff_.reset();
    }
    void close() {
        ready_ = false;
        mailbox.disconnected();
        inbox_.disconnected();
        socket_.stop();
        status_.close();
        nextBroker_ = brokerBackoff_.next();
    }

    orfio::status::Publisher status_;
    Inbox inbox_;
    std::string boot_;
    uint64_t session_ = 0;
    WiFiClient socket_;
    IPAddress broker_;
    lwmqtt_client_t mqtt_{};
    uint8_t tx_[640]{}, rx_[640]{};
    uint64_t keepAliveTimer_ = 0, commandTimer_ = 0;
    char clientId_[18]{};
    uint32_t linkEpoch_ = 0;
    uint64_t nextBroker_ = 0;
    orfio::WifiStation station_;
    Backoff brokerBackoff_;
    bool mqttEnabled_ = false, ready_ = false, bootSent_ = false;
};
Network network;
bool enabled = false;
void networkTask(void*) {
    for (;;) {
        network.tick();
        vTaskDelay(pdMS_TO_TICKS(10) > 0 ? pdMS_TO_TICKS(10) : 1);
    }
}
}

void setup() {
    Serial.begin(115200);
#if ORFIO_HALL_SERVO_BENCH
    hallbench::setup();
#endif
    enabled = network.begin();
    if (enabled && xTaskCreate(networkTask, "hall-mqtt", 6144, nullptr, 1, nullptr) != pdPASS) {
        mailbox.disconnected();
        enabled = false;
    }
    Serial.println(enabled ? "Hall: networking enabled; actuator unavailable" :
                             "Hall: networking disabled; actuator unavailable");
}
void loop() {
    if (enabled) coordinator.tick(uptime());
#if ORFIO_HALL_SERVO_BENCH
    hallbench::loop();
#else
    vTaskDelay(1);
#endif
}
