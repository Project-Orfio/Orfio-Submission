#pragma once
#include <WiFi.h>
#include <cstring>

#ifndef ORFIO_WIFI_SSID_2
#define ORFIO_WIFI_SSID_2 ""
#define ORFIO_WIFI_PASSWORD_2 ""
#endif
#ifndef ORFIO_WIFI_SSID_3
#define ORFIO_WIFI_SSID_3 ""
#define ORFIO_WIFI_PASSWORD_3 ""
#endif
#ifndef ORFIO_MQTT_ADDRESS_2
#define ORFIO_MQTT_ADDRESS_2 ""
#endif
#ifndef ORFIO_MQTT_ADDRESS_3
#define ORFIO_MQTT_ADDRESS_3 ""
#endif

namespace orfio {
class WifiStation {
public:
    static bool configured() {
        for (const auto& network : networks()) if (valid(network)) return true;
        return false;
    }

    static bool distinctPassword(const char* password) {
        for (const auto& network : networks())
            if (valid(network) && std::strcmp(password, network.password) == 0) return false;
        return true;
    }

    bool begin(const char* hostname) {
        if (!configured()) return false;
        WiFi.persistent(false);
        if (!WiFi.mode(WIFI_STA)) return false;
        WiFi.setAutoReconnect(false);
        WiFi.setHostname(hostname);
        return true;
    }

    void tick(uint64_t now) {
        if (WiFi.status() == WL_CONNECTED) {
            if (attemptUntil_) {
                Serial.print("Orfio DHCP address: ");
                Serial.println(WiFi.localIP());
            }
            attemptUntil_ = 0;
            return;
        }
        if (attemptUntil_) {
            if (now < attemptUntil_) return;
            WiFi.disconnect();
            current_ = (current_ + 1) % 3;
            attemptUntil_ = 0;
            retryAt_ = now + 750;
            return;
        }
        if (now < retryAt_) return;
        for (unsigned i = 0; i < 3; ++i, current_ = (current_ + 1) % 3) {
            const auto& network = networks()[current_];
            if (!valid(network)) continue;
            WiFi.begin(network.ssid, network.password);
            attemptUntil_ = now + 10000;
            return;
        }
    }

    bool brokerAddress(IPAddress& address) const {
        const char* selected = networks()[current_].broker;
        if (!selected[0]) selected = ORFIO_MQTT_ADDRESS;
        return address.fromString(selected) && address[0] != 0 &&
               address[0] != 127 && address[0] < 224;
    }

private:
    struct Credential { const char* ssid; const char* password; const char* broker; };
    static const Credential (&networks())[3] {
        static const Credential list[] = {
            {ORFIO_WIFI_SSID, ORFIO_WIFI_PASSWORD, ORFIO_MQTT_ADDRESS},
            {ORFIO_WIFI_SSID_2, ORFIO_WIFI_PASSWORD_2, ORFIO_MQTT_ADDRESS_2},
            {ORFIO_WIFI_SSID_3, ORFIO_WIFI_PASSWORD_3, ORFIO_MQTT_ADDRESS_3},
        };
        return list;
    }
    static bool valid(const Credential& network) {
        const auto size = std::strlen(network.password);
        return network.ssid[0] && std::strlen(network.ssid) <= 32 && size >= 8 && size <= 63;
    }
    unsigned current_ = 0;
    uint64_t attemptUntil_ = 0, retryAt_ = 0;
};
} // namespace orfio
