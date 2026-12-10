#!/usr/bin/env python3
"""Configure both Orfio devices on this computer."""
from getpass import getpass
from ipaddress import IPv4Address
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
PATHS = [ROOT / "firmware" / node / "include" / "local_config.h"
         for node in ("gate-node", "hall-node")]


def checked(value, name, minimum=1, maximum=63):
    if not minimum <= len(value.encode("utf-8")) <= maximum or not value.isprintable():
        raise ValueError(f"Invalid {name} length or characters")
    return value


def broker_ip(value):
    address = IPv4Address(value)
    lan = (address.packed[0] == 10 or address.packed[:2] == b"\xc0\xa8" or
           address.packed[0] == 172 and 16 <= address.packed[1] <= 31)
    if not lan:
        raise ValueError("Use a private IPv4 address for the Orfio broker")
    return str(address)


def put(source, settings):
    for name, value in settings.items():
        pattern = rf"(?m)^[ \t]*#define[ \t]+{name}\b[^\n]*"
        line = f"#define {name} {value}"
        source, count = re.subn(pattern, lambda _: line, source)
        if count > 1:
            raise ValueError(f"Duplicate local define: {name}")
        if not count:
            source = source.rstrip() + "\n" + line + "\n"
    return source


def configure():
    for path in PATHS:
        subprocess.run(["git", "-C", str(ROOT), "check-ignore", "-q", str(path)], check=True)
        if path.is_symlink() or path.exists() and not path.is_file():
            raise ValueError("Local configuration must be a regular file")
    if any(path.exists() for path in PATHS) and input(
            "Update existing local headers and keep other calibration settings? [y/N] ").lower() != "y":
        return
    live = input("Mode [demo/bench] (Enter for demo): ").strip().lower()
    if live not in ("", "demo", "bench"):
        raise ValueError("Choose demo or bench")
    live = live != "bench"
    networks = []
    for label in ("Phone hotspot", "Home Wi-Fi (optional)", "Fallback Wi-Fi (optional)"):
        ssid = input(f"{label} SSID: ")
        if not ssid and networks:
            networks.append(("", "", ""))
            continue
        checked(ssid, "SSID", 1, 32)
        if any(ssid == network[0] for network in networks):
            raise ValueError("List each SSID only once")
        password = checked(getpass(f"{label} Wi-Fi password: "), "Wi-Fi password", 8)
        address = input(f"{label} broker IPv4{'' if not networks else ' (Enter to use primary)'}: ") if live else ""
        networks.append((ssid, password, broker_ip(address) if address or (live and not networks) else ""))
    key = checked(getpass("Separate Hall dashboard and OTA password (16–63 bytes): "), "OTA password", 16)
    if any(key == password for _, password, _ in networks):
        raise ValueError("The dashboard and OTA password must differ from all Wi-Fi passwords")
    ota = input("Enable authenticated OTA on this trusted private network? [y/N] ").lower() == "y"
    common = {}
    for i, (ssid, password, address) in enumerate(networks, start=1):
        suffix = "" if i == 1 else f"_{i}"
        for name, value in (("WIFI_SSID", ssid), ("WIFI_PASSWORD", password), ("MQTT_ADDRESS", address)):
            common["ORFIO_" + name + suffix] = json.dumps(value, ensure_ascii=False)
    common.update(ORFIO_BENCH_OTA_PASSWORD=json.dumps(key, ensure_ascii=False),
                  ORFIO_BENCH_OTA=str(int(ota)), ORFIO_ENABLE_STATUS=str(int(live)))
    settings = (
        {"ORFIO_GATE_BENCH": str(int(not live)), "ORFIO_BENCH_SENSOR_MASK": "3",
         "ORFIO_BENCH_WIFI": "1", "ORFIO_ENABLE_GATE_SESSION": str(int(live))},
        {"ORFIO_HALL_SERVO_BENCH": "1", "ORFIO_HALL_BENCH_ONLY": str(int(not live))},
    )
    rendered = []
    for path, extra in zip(PATHS, settings):
        if live:
            device = path.parent.parent.name
            user = input(f"{device} broker account: ")
            if not re.fullmatch(r"[A-Za-z0-9_-]{1,63}", user):
                raise ValueError("Broker account names use letters, numbers, hyphens and underscores")
            password = checked(getpass(f"{device} broker password: "), "MQTT password")
            extra.update(ORFIO_MQTT_USER=json.dumps(user, ensure_ascii=False),
                         ORFIO_MQTT_PASSWORD=json.dumps(password, ensure_ascii=False))
        data = (path if path.exists() else path.with_name("local_config.example.h")).read_text(encoding="utf-8")
        rendered.append(put(data, common | extra))
    for path, data in zip(PATHS, rendered):
        fd, staging = tempfile.mkstemp(prefix=".local-config-", dir=path.parent)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as stream:
                stream.write(data)
            os.replace(staging, path)
        finally:
            Path(staging).unlink(missing_ok=True)
        print("Updated", path.relative_to(ROOT))
    print("Discovery: orfio-gate.local and orfio-hall.local, or check the serial DHCP address.")


if __name__ == "__main__":
    try:
        configure()
    except (EOFError, KeyboardInterrupt, ValueError) as exc:
        raise SystemExit(f"Configuration stopped. {exc}")
