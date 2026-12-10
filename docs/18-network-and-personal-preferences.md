# 18 — Network Modes & Per-Developer AI Preferences

## A. Preferred demo/dev network: phone hotspot
Use one phone hotspot as the Orfio access point when it passes the preflight below. Connect:
- server laptop;
- Gate ESP32;
- Hall ESP32;
- door tablet;
- lecturer tablet.

Benefits:
- one network instead of router + separate internet path;
- mobile data gives cloud AI access;
- no upstream LAN cable required.

### Hotspot preflight — do this before depending on it
1. Enable hotspot and mobile data.
2. Connect both laptops or laptop + tablet.
3. Start a temporary local HTTP server on the server laptop.
4. From the second client, open the server laptop's hotspot-LAN IP and confirm local peer traffic works.
5. Confirm the server laptop still reaches the internet.
6. Leave hotspot idle for several minutes and verify it does not auto-disable.
7. Record the phone/hotspot settings that worked.

### F-29 peer probe

From the repository root, using the existing Node runtime:

    node scripts/network-preflight.mjs --list
    node scripts/network-preflight.mjs --bind <actual-Orfio-Wi-Fi-IPv4>

Select the actual Wi-Fi interface, not a Docker, VPN or tether interface. The temporary server binds only that assigned private IPv4 on an ephemeral port and prints a probe URL. Open the URL in the door tablet, lecturer tablet and second laptop separately; note which devices display the peer-probe success message. The terminal counts distinct remote source IPs (not authenticated devices). Stop with Ctrl+C; it also expires after five minutes by default. No app data is served. If no remote private address reaches it, the command exits with code 2.

Repeat with mobile data disabled and again after an idle interval. A failed test may reflect an incorrect interface, local firewall, hotspot isolation or Wi-Fi sleep; do not disable the firewall globally. Try the old-router fallback when the hotspot cannot carry peer traffic. Check internet separately if the optional voice assistant needs it. This probe does not qualify MQTT ACLs, certificate trust, app security or actual ESP32 connectivity; use their documented checks after peer reachability. Record actual device observations in Issue #47; local loopback tests are not physical LAN evidence.

If step 4 fails and peer traffic cannot be restored safely, use the fallback mode.

## B. Fallback network: old router + USB tether
The old router creates the Orfio local Wi-Fi LAN. It does **not** need internet. Connect all ESP32/tablet devices and the server laptop to it over Wi-Fi. Connect the phone to the server laptop via USB tethering for cloud internet.

The server laptop then has two interfaces:
- Wi-Fi -> Orfio local subnet;
- USB tether -> internet.

Do not assume the old router supports phone Wi-Fi WAN/repeater/WISP unless its model is verified. No upstream Ethernet/LAN cable is required for this fallback.

## C. Network configuration rules
- SSID/password are local secrets; never commit them.
- Broker/server host is configuration, not a source-code constant.
- Never assume a specific hotspot subnet.
- P0 manual operation must survive loss of mobile data.
- Voice/cloud AI is allowed to show degraded/offline state if internet is lost.
- The app should visibly show device/network status.

## D. Personal AI response language
Response language belongs to each developer, not the shared repository. Gemini officially supports global user context in `~/.gemini/GEMINI.md`; use that for personal defaults.

### Ammar — global preference
Add to Ammar's user-level `~/.gemini/GEMINI.md` (create it if needed):
```md
# Personal response preference
- Default conversational response language: English.
- If I explicitly ask for Arabic or another language, follow the current request.
- For Project Orfio, keep code, identifiers, Git commits, GitHub Issue/PR titles, contracts, and canonical technical documentation in English unless explicitly instructed otherwise.
```

### Omar — global preference
Add to Omar's user-level `~/.gemini/GEMINI.md`:
```md
# تفضيل لغة الرد
- لغة الرد الافتراضية في المحادثة: العربية.
- إذا طلبت الإنجليزية أو لغة أخرى بشكل صريح، اتبع الطلب الحالي.
- في Project Orfio تظل أسماء الكود والـ identifiers والـ Git commits وعناوين GitHub Issues/PRs والـ contracts والوثائق التقنية الأساسية بالإنجليزية ما لم يُطلب غير ذلك صراحةً.
```

This file is intentionally **not committed as a per-person setting**. The shared repo only states the language policy; each machine stores its own default.

### Verify loaded preference
Use Gemini memory/context inspection (`/memory show` or the equivalent available in your Antigravity/Gemini environment) and confirm both global personal preference and repository rules are active.
