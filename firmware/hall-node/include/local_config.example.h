#pragma once
// Copy to local_config.h. Default configuration does not connect.
#define ORFIO_WIFI_SSID ""
#define ORFIO_WIFI_PASSWORD ""
#define ORFIO_MQTT_ADDRESS ""
#define ORFIO_MQTT_PORT 1883
#define ORFIO_MQTT_USER ""
#define ORFIO_MQTT_PASSWORD ""
#define ORFIO_DEVICE_ID "hall-01"
#define ORFIO_ACTUATOR_ID "light-01"

// Enable only after the broker permits QoS1 non-retained Hall status publications and Will.
#define ORFIO_ENABLE_STATUS 0
