# 00 — Project Charter

## Identity
- GitHub org: `Project-Orfio`
- Repo: `Project-Orfio/Orfio`
- Course: UR112 — Introduction to Computers
- Team: 5 total members; **2 active technical developers right now**. The others can join later for hardware, QA, testing, documentation, implementation, and review.

## Mission
Build a reliable, explainable smart attendance + lecture-hall management demonstration that combines software, embedded hardware, digital transformation, I/O, logic, data representation, networking, and optional AI assistance without unsafe scope.

## System scope
### Attendance / Gate
- MFRC522 + compatible 13.56MHz cards;
- two HC-SR04 sensors used as S1/S2 with sequential pinging;
- identified pending entry + physical passage confirmation;
- automatic occupancy exit without requiring RFID in P0;
- door tablet states and fallback mechanisms.

### Software
- web/tablet UI;
- local server/domain logic;
- SQLite/audit/reporting;
- shared runtime contracts;
- simulator-first development;
- UR112 visualizer.

### Hall control
- Hall ESP32;
- one MG90S light-switch experiment first;
- additional servo actuators only after physical validation;
- IR capture/replay if projector/screen remotes are verified as IR.

### Assistant
- optional professor push-to-talk/voice assistant;
- strict whitelisted function/tool calls into existing server services;
- no direct LLM→GPIO path;
- manual controls remain fallback.

## Explicit current exclusions unless reopened
Face recognition, industrial UHF walk-by RFID, real automatic door locking, university mains rewiring, fake cardboard gate, unnecessary OLED/LED/buzzer hardware UI, physical logic IC side demonstration, unverified PIR/mmWave/DHT/LDR automation.
