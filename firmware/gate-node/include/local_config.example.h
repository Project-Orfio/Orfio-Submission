#pragma once

// Copy to local_config.h. An empty SSID or broker address disables networking.
#define ORFIO_WIFI_SSID ""
#define ORFIO_WIFI_PASSWORD ""
#define ORFIO_MQTT_ADDRESS ""
#define ORFIO_MQTT_PORT 1883
#define ORFIO_MQTT_USER ""
#define ORFIO_MQTT_PASSWORD ""
#define ORFIO_DEVICE_ID "gate-01"

// GPIO numbers, not physical header positions. Confirm the delivered revision first.
#define ORFIO_RFID_SCK 18
#define ORFIO_RFID_MISO 19
#define ORFIO_RFID_MOSI 23
#define ORFIO_RFID_CS 25
#define ORFIO_RFID_RST 26

// F-09 provisional GPIOs. Divide each 5 V ECHO to a verified ESP32-safe level.
#define ORFIO_S1_TRIG 27
#define ORFIO_S1_ECHO 34
#define ORFIO_S2_TRIG 32
#define ORFIO_S2_ECHO 35
// Tune against a measured fixed background and actual walking trials.
#define ORFIO_PASSAGE_ENTER_MM 600
#define ORFIO_PASSAGE_CLEAR_MM 800
#define ORFIO_PASSAGE_STABLE_PAIRS 2
#define ORFIO_PASSAGE_TIMEOUT_MS 4000
#define ORFIO_PING_QUIET_MS 60
#define ORFIO_PAIR_MAX_SKEW_MS 180
#define ORFIO_PAIR_MAX_GAP_MS 350

// Optional USB-only diagnostic firmware. Leave networking and both sensors off for the first upload.
// #define ORFIO_GATE_BENCH 1
// #define ORFIO_BENCH_SENSOR_MASK 0 // 0 = none, 1 = S1, 2 = S2, 3 = both

// Enable only after the broker permits QoS1 non-retained Gate status publications and Will.
#define ORFIO_ENABLE_STATUS 0

// Enable with ORFIO_GATE_SESSION_ID on the server; legacy bench default only.
#define ORFIO_ENABLE_GATE_SESSION 0
