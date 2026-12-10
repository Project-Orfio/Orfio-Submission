#!/usr/bin/env python3
"""One-command Fedora demonstration using already-flashed private settings."""
from argparse import ArgumentParser
import importlib.util
from ipaddress import IPv4Address, IPv4Network
import json
import os
from pathlib import Path
import signal
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
parser = ArgumentParser(description=__doc__)
parser.add_argument("--rebind", action="store_true", help="Reconfigure the boards for a changed LAN IPv4 via OTA")
parser.add_argument("--no-welcome", action="store_true", help="Keep names off the student door")
parser.add_argument("--no-hall", action="store_true", help="Run attendance with Hall controls disabled")
args = parser.parse_args()
spec = importlib.util.spec_from_file_location("orfio_prepare", ROOT / "tools/prepare-live-demo.py")
prepare = importlib.util.module_from_spec(spec)
spec.loader.exec_module(prepare)

toolchain = Path.home() / ".local/share/devbridge-orfio/toolchain/node_modules/.bin"
os.environ["PATH"] = str(toolchain) + os.pathsep + os.environ["PATH"]
prefix = Path.home() / ".local/share/orfio-fedora/mosquitto-2.1.4/usr"
plugins = prefix / "lib64"
if not (plugins / "mosquitto_acl_file.so").is_file():
    plugins = prefix / "lib"
os.umask(0o077)
os.chdir(ROOT)
gate = prepare.local_fields("gate-node")
hall = prepare.local_fields("hall-node")
addresses = json.loads(subprocess.check_output(["ip", "-j", "-4", "addr", "show", "up"]))
local_ips = {a["local"] for i in addresses for a in i.get("addr_info", [])}
known = [gate.get("ORFIO_MQTT_ADDRESS" + suffix) for suffix in ("", "_2", "_3")]
hall_ips = {hall.get("ORFIO_MQTT_ADDRESS" + suffix) for suffix in ("", "_2", "_3")}
with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as route:
    route.connect(("192.0.2.1", 9))
    ip = route.getsockname()[0]
with socket.socket() as probe:
    probe.settimeout(0.3)
    if probe.connect_ex(("127.0.0.1", 3443)) == 0:
        raise SystemExit("Orfio is already running. Stop the previous launcher before restarting.")
if ip not in local_ips or not any(IPv4Address(ip) in IPv4Network(network) for network in
        ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")):
    raise SystemExit("Connect the laptop to its private demo LAN.")
if ip not in known or ip not in hall_ips:
    if not args.rebind:
        raise SystemExit("Saved broker address differs. When both boards are ready for OTA, run python3 tools/quick-start-demo.py --rebind.")
    peers = [IPv4Network(f"{a['local']}/{a['prefixlen']}", strict=False)
             for link in addresses for a in link.get("addr_info", []) if a["local"] == ip]
    networks = subprocess.check_output(["nmcli", "-t", "--escape", "no", "-f",
        "ACTIVE,SSID", "device", "wifi", "list", "--rescan", "no"], text=True).splitlines()
    ssids = {line[4:] for line in networks if line.startswith("yes:")}
    spec = importlib.util.spec_from_file_location("orfio_config", ROOT / "tools/configure-wireless-bench.py")
    config = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(config)
    changes = []
    for device, settings in (("gate", gate), ("hall", hall)):
        slots = [suffix for suffix in ("", "_2", "_3") if settings.get("ORFIO_WIFI_SSID" + suffix) in ssids]
        address = socket.gethostbyname(f"orfio-{device}.local")
        if len(slots) != 1 or not settings.get("ORFIO_BENCH_OTA_PASSWORD") or address == ip or not any(
                IPv4Address(address) in subnet for subnet in peers):
            raise SystemExit(f"{device}: could not safely match configured Wi-Fi and OTA destination.")
        header = ROOT / f"firmware/{device}-node/include/local_config.h"
        subprocess.run(["git", "check-ignore", "-q", str(header)], check=True)
        old = header.read_text()
        new = config.put(old, {"ORFIO_MQTT_ADDRESS" + slots[0]: json.dumps(ip)})
        changes.append((device, address, header, old, new))
    pio_python = Path.home() / ".local/share/orfio-fedora/platformio-6.2.0/bin/python"
    for device, address, header, old, new in changes:
        if old == new:
            continue
        with tempfile.NamedTemporaryFile(dir=header.parent, delete=False) as temporary:
            temporary.write(new.encode())
        os.replace(temporary.name, header)
        try:
            subprocess.run([pio_python, ROOT / "tools/quick-ota.py", device, "--ip", address], check=True)
        except BaseException:
            header.write_text(old)
            raise
name = "live-demo-" + ip.replace(".", "-")
directory = ROOT / "data/local" / name
shared_db = ROOT / "data/local/orfio-live.sqlite"
# Preserve existing enrollment, attendance and lecture state on first upgrade.
# Network-specific files are retained for broker bindings and TLS certificates only.
previous = sorted((ROOT / "data/local").glob("live-demo-*/demo.sqlite"))
if not directory.exists():
    prepare.setup(SimpleNamespace(bind=ip, mosquitto_prefix=str(prefix), name=name,
        start=None, end=None, port=1883, loopback_smoke=False,
        card_uid=os.environ.get("ORFIO_DEMO_CARD_UID", "")))
else:
    for filename in ("server.env", "mosquitto.conf", "demo.sqlite", "ca.pem", "server.pem", "server.key"):
        if not (directory / filename).is_file():
            raise SystemExit("Incomplete previous setup in " + str(directory) + ". Rename it before retrying.")
# First startup after the upgrade imports the existing live database exactly once.
# SQLite backup includes committed WAL data, unlike copying the main file.
if not shared_db.exists():
    override = os.environ.get("ORFIO_IMPORT_DEMO_DB")
    if override:
        source_db = Path(override).resolve(strict=True)
    elif len(previous) == 1:
        source_db = previous[0]
    elif not previous:
        source_db = directory / "demo.sqlite"
    else:
        raise SystemExit("Multiple previous demo databases found. Set ORFIO_IMPORT_DEMO_DB to the authoritative existing demo.sqlite once.")
    subprocess.run(["git", "check-ignore", "-q", str(shared_db)], check=True)
    temporary = shared_db.with_name(".orfio-live-" + str(os.getpid()) + ".sqlite")
    try:
        with sqlite3.connect(source_db.resolve().as_uri() + "?mode=ro", uri=True) as src, sqlite3.connect(temporary) as dst:
            src.backup(dst)
            if dst.execute("PRAGMA integrity_check").fetchone() != ("ok",):
                raise RuntimeError("Database backup integrity check failed")
        os.chmod(temporary, 0o600)
        # Link without replacing another process's already-created database.
        try:
            os.link(temporary, shared_db)
        except FileExistsError:
            pass
        print("Persistent demo database:", shared_db)
    finally:
        temporary.unlink(missing_ok=True)
# Existing environment files can still contain the original per-LAN DB path.
# Set the same canonical path in every service's environment (Node env overrides env-file).
os.environ["ORFIO_DASHBOARD_DB_PATH"] = str(shared_db)
# Keep command-line tools that load server.env on the same database too.
for env_file in (ROOT / "data/local").glob("live-demo-*/server.env"):
    lines = env_file.read_text().splitlines()
    setting = "ORFIO_DASHBOARD_DB_PATH=" + json.dumps(str(shared_db))
    updated = [line for line in lines if not line.startswith("ORFIO_DASHBOARD_DB_PATH=")] + [setting]
    if updated != lines:
        pending = env_file.with_name(".server-env-" + str(os.getpid()))
        try:
            pending.write_text("\n".join(updated) + "\n")
            os.chmod(pending, 0o600)
            os.replace(pending, env_file)
        finally:
            pending.unlink(missing_ok=True)
for file in ("apps/server/dist/index.js", "apps/web/.next/BUILD_ID"):
    if not (ROOT / file).is_file():
        raise SystemExit("Missing software build: " + file + ". Use the already-built candidate checkout.")

processes = []
def launch(label, args, host, port, env=None):
    with socket.socket() as probe:
        probe.settimeout(0.3)
        if probe.connect_ex((host, port)) == 0:
            raise RuntimeError(f"{label}: port {port} already in use; close the previous demo first.")
    log = directory / (label + ".log")
    with log.open("a") as out:
        p = subprocess.Popen(args, cwd=ROOT, env=env, stdout=out, stderr=subprocess.STDOUT,
                             start_new_session=True)
    processes.append(p)
    deadline = time.monotonic() + 25
    while time.monotonic() < deadline:
        if p.poll() is not None:
            break
        try:
            with socket.create_connection((host, port), timeout=0.4):
                print(label + ": ready", flush=True)
                return
        except OSError:
            time.sleep(0.3)
    print(log.read_text(errors="replace")[-4000:], file=sys.stderr)
    raise RuntimeError(label + " failed to start; log: " + str(log))

try:
    launch("broker", [str(prefix / "bin/mosquitto"), "-c", str(directory / "mosquitto.conf")],
           ip, 1883, os.environ | {"LD_LIBRARY_PATH": str(plugins)})
    launch("web", ["pnpm", "--filter", "@orfio/web", "start"], "127.0.0.1", 3000)
    launch("server", ["node", "--env-file=" + str(directory / "server.env"), "apps/server/dist/index.js"],
           "127.0.0.1", 3443, os.environ | {"ORFIO_PRIVATE_DEMO_DIRECT": "1",
               "ORFIO_PRIVATE_DEMO_WELCOME": str(int(not args.no_welcome)),
               "ORFIO_DEMO_HALL_DISABLED": str(int(args.no_hall))})
    if not args.no_hall:
        launch("hall-calibration", [sys.executable, str(ROOT / "tools/hall-local-proxy.py")],
               "127.0.0.1", 3080)
    print("\nORFIO READY", flush=True)
    print("Lecturer: https://127.0.0.1:3443/lecturer")
    print("Student door: https://" + ip + ":8443/door")
    for device in ("gate", "hall"):
        hostname = f"orfio-{device}.local"
        try:
            print(f"{device.title()}: http://{hostname}/ (IP: http://{socket.gethostbyname(hostname)}/)")
        except socket.gaierror:
            print(f"{device.title()}: http://{hostname}/ (DHCP fallback: router device list)")
    if not args.no_hall:
        print("Hall calibration: http://127.0.0.1:3080/")
    print("Database: " + str(shared_db))
    print("Public demo CA: " + str(directory / "ca.pem"))
    print("\nKeep this terminal open. Ctrl+C stops the demo.", flush=True)
    while all(p.poll() is None for p in processes):
        time.sleep(1)
    raise RuntimeError("A demo service exited; check the logs in " + str(directory))
except KeyboardInterrupt:
    print("\nStopping Orfio.")
finally:
    for p in reversed(processes):
        try:
            os.killpg(p.pid, signal.SIGTERM)
        except ProcessLookupError:
            pass
    for p in reversed(processes):
        try:
            p.wait(timeout=5)
        except subprocess.TimeoutExpired:
            try:
                os.killpg(p.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            p.wait()
