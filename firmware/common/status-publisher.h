#pragma once
#include <array>
#include <cstdint>
#include <cstdio>
#include <cstring>

namespace orfio {
namespace status {
constexpr uint64_t heartbeatMs = 5000;
constexpr char gateTopic[] = "orfio/v1/gate/status";
constexpr char hallTopic[] = "orfio/v1/hall/status";
using Frame = std::array<char, 224>;

// Network-task owned. Each CONNECT gets a fresh random ID and a prebuilt Will.
// Never queue status frames or retry old heartbeat payloads after reconnect.
class Publisher {
public:
    bool begin(const char* id, const std::array<uint8_t, 8>& nonce) {
        close();
        if (!id || !validId(id)) return false;
        std::memcpy(device_, id, std::strlen(id) + 1);
        constexpr char hex[] = "0123456789abcdef";
        for (size_t i = 0; i < nonce.size(); ++i) {
            connection_[2*i] = hex[nonce[i] >> 4];
            connection_[2*i+1] = hex[nonce[i] & 15];
        }
        connection_[16] = '\0';
        const int n = std::snprintf(will_.data(), will_.size(),
            "{\"schemaVersion\":1,\"deviceId\":\"%s\",\"connectionId\":\"%s\",\"kind\":\"offline\"}",
            device_, connection_);
        prepared_ = n > 0 && static_cast<size_t>(n) < will_.size();
        return prepared_;
    }
    const char* will() const { return will_.data(); }
    void connected(uint64_t now) {
        active_ = prepared_;
        next_ = now;
    }
    void close() {
        prepared_ = false;
        active_ = false;
        sequence_ = 0;
        next_ = 0;
        will_[0] = '\0';
    }
    bool due(uint64_t now) const { return active_ && now >= next_; }
    bool heartbeat(uint64_t now, Frame& frame) {
        if (!due(now) || sequence_ == UINT32_MAX) return false;
        ++sequence_;
        const int n = std::snprintf(frame.data(), frame.size(),
            "{\"schemaVersion\":1,\"deviceId\":\"%s\",\"connectionId\":\"%s\",\"kind\":\"heartbeat\",\"sequence\":%lu,\"uptimeMs\":%lu}",
            device_, connection_, static_cast<unsigned long>(sequence_),
            static_cast<unsigned long>(static_cast<uint32_t>(now)));
        if (n <= 0 || static_cast<size_t>(n) >= frame.size()) return false;
        next_ = now + heartbeatMs;
        return true;
    }
private:
    static bool alnum(char c) {
        return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9');
    }
    static bool validId(const char* id) {
        const auto len = std::strlen(id);
        if (len == 0 || len > 64 || !alnum(id[0])) return false;
        for (size_t i = 1; i < len; ++i)
            if (!alnum(id[i]) && id[i] != '.' && id[i] != '_' && id[i] != ':' && id[i] != '-') return false;
        return true;
    }
    char device_[65]{}, connection_[17]{};
    Frame will_{};
    uint64_t next_ = 0;
    uint32_t sequence_ = 0;
    bool prepared_ = false, active_ = false;
};
}
}
