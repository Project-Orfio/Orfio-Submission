# 06 — Hardware Integration Notes
Final GPIO numbers freeze only after exact ESP32 revision is physically confirmed.

## Gate
Classic USB-C ESP32 + MFRC522 + 2x HC-SR04. Both ECHO lines require safe voltage division before ESP32 GPIO. Never trigger both ultrasonics simultaneously.

## Hall
ESP32 + one MG90S initially. Servo powered from external 5V power-bank rail, not ESP32 3.3V; common ground required; bulk electrolytic near servo rail. IR only after room verification.

## Power
Gate bank powers Gate ESP32 via USB-C; low-power modules use appropriate board rails. Hall bank powers Hall ESP32 via USB-C and servo via USB-A 5V breakout/common ground. Router may use wall power.
