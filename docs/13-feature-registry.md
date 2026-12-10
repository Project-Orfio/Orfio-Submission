# 13 — Feature Registry

This registry describes the **whole Orfio system**, not only P0. Priorities indicate demo necessity/risk. Developers may intentionally work in any lane after checking dependencies.

| ID | Feature | Priority | Main area | Dependency / gate |
|---|---|---|---|---|
| F-00 | Repository/tooling/CI | P0 | foundation | none |
| F-01 | Shared runtime contracts | P0 | contracts | F-00 |
| F-02 | SQLite schema + audit + seed | P0 | db/server | F-00/01 |
| F-03 | Device gateway + simulator | P0 | server/tools | F-01 |
| F-04 | Attendance/occupancy engine | P0 | core/server | F-01/02 |
| F-05 | Door tablet UI | P0 | web | stable outcome contracts |
| F-06 | Lecturer dashboard | P0 | web/server | F-02/04 |
| F-07 | UR112 visualizer | P0 | web | contract/event data |
| F-08 | Gate firmware RFID | P0 | firmware | hardware + F-01 |
| F-09 | Gate S1/S2 direction | P0 | firmware | hardware + safe wiring |
| F-10 | Hall command/ack firmware | P0 | hall/server | F-01 |
| F-11 | One light-switch servo demo | P0/P1 | hall hardware | physical verification |
| F-12 | CSV/report export | P0/P1 | server/web | DB |
| F-13 | Manual student-ID fallback | P0/P1 | web/server | policy decision |
| F-14 | QR/barcode card fallback | P1 | web | actual card code verified |
| F-15 | IR capture/replay framework | P1 | hall firmware | actual remote verified IR |
| F-16 | Projector IR controls | P1 | hall | F-15 + projector verification |
| F-17 | Screen IR controls | P1 | hall | F-15 + screen verification |
| F-18 | Additional light zones/servos | P1/P2 | hall | first servo/mount proven |
| F-19 | Professor push-to-talk assistant | P1 | server/web/AI | validated server command layer |
| F-20 | Gemini structured tool calling | P1 | server/AI | F-19 + current SDK docs |
| F-21 | Local keyword fallback for voice | P1/P2 | server | F-19 |
| F-22 | Offline/degraded-state UX | P0 | web/server | device statuses |
| F-23 | Device heartbeat/LWT/health | P0 | protocol/server | MQTT |
| F-24 | Hardware simulator scenarios | P0 | tools/tests | contracts/core |
| F-25 | End-to-end demo scenario suite | P0 | QA | core flows |
| F-26 | Exact identified exit tracking | P2 | attendance | UX decision; extra interaction |
| F-27 | Presence fusion/mmWave | P2 | future hardware | only if counter reliability needs it |
| F-28 | More hall appliances/protocols | P2 | future | verification/safety |
| F-29 | Network preflight + hotspot/router fallback | P0 | foundation/devops | before hardware integration/demo |

## Feature branch rule
A feature can be started early if:
1. its direct prerequisites are satisfied or mockable;
2. it is behind a stable interface/mocked adapter when hardware/dependency is missing;
3. it does not silently redefine shared contracts;
4. its incomplete state cannot break the current demo path.
