#!/usr/bin/env python3
"""Prepare a new private Orfio hardware demo. Run from a built checkout."""
from argparse import ArgumentParser
from datetime import datetime, timedelta, timezone
from getpass import getpass
from ipaddress import IPv4Address, IPv4Network
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import subprocess

ROOT = Path(__file__).resolve().parents[1]
ENV_FIELD = re.compile(r'^#define[ \t]+(ORFIO_[A-Z_0-9]+)[ \t]+("(?:[^"\\]|\\.)*")$', re.M)


def local_fields(node):
    path = ROOT / "firmware" / node / "include" / "local_config.h"
    return {name: json.loads(value) for name, value in ENV_FIELD.findall(path.read_text(encoding="utf-8"))}


def utc(value):
    return value.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def setup(args):
    if args.loopback_smoke:
        address = "127.0.0.1"
        gate = {"ORFIO_MQTT_USER": "synthetic-gate", "ORFIO_MQTT_PASSWORD": secrets.token_urlsafe(24),
                "ORFIO_DEVICE_ID": "gate-01"}
        hall = {"ORFIO_MQTT_USER": "synthetic-hall", "ORFIO_MQTT_PASSWORD": secrets.token_urlsafe(24),
                "ORFIO_DEVICE_ID": "hall-01"}
    else:
        ip = IPv4Address(args.bind)
        if not any(ip in IPv4Network(network) for network in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")):
            raise ValueError("Bind the live broker to a private LAN address")
        address = str(ip)
        gate, hall = (local_fields(node) for node in ("gate-node", "hall-node"))
        if any(address not in (fields.get("ORFIO_MQTT_ADDRESS" + suffix)
                               for suffix in ("", "_2", "_3")) for fields in (gate, hall)):
            raise ValueError("Both local firmware headers must list this broker address")
    accounts = [(fields["ORFIO_MQTT_USER"], fields["ORFIO_MQTT_PASSWORD"]) for fields in (gate, hall)]
    accounts.append(("orfio-ingest", secrets.token_urlsafe(24)))
    if (len({name for name, _ in accounts}) != 3 or
            any(not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", name) or not password or "\n" in password
                for name, password in accounts)):
        raise ValueError("Use distinct account names and nonempty passwords; names use letters, digits, hyphens or underscores")
    defaults = datetime.now(timezone.utc)
    begin = datetime.fromisoformat(args.start) if args.start else defaults - timedelta(minutes=5)
    end = datetime.fromisoformat(args.end) if args.end else defaults + timedelta(hours=24)
    if not begin.tzinfo or not end.tzinfo or begin >= end:
        raise ValueError("Use an ordered lecture interval with an explicit time-zone offset")
    requested_uid = getattr(args, "card_uid", None)
    uid = "" if args.loopback_smoke else (requested_uid if requested_uid is not None else
        getpass("Demo card UID in hex (Enter to skip mapping): ")).strip().upper()
    if uid and not re.fullmatch(r"(?:[0-9A-F]{8}|[0-9A-F]{14}|[0-9A-F]{20})", uid):
        raise ValueError("Expected 8, 14 or 20 hexadecimal digits for a demo card")
    output = ROOT / "data" / "local" / args.name
    if not re.fullmatch(r"[a-zA-Z0-9_-]+", args.name):
        raise ValueError("Choose a simple name for the new private run directory")
    subprocess.run(["git", "-C", str(ROOT), "check-ignore", "-q", str(output)], check=True)
    os.umask(0o077)
    output.mkdir(mode=0o700, parents=True, exist_ok=False)
    def write(name, contents):
        (output / name).write_text(contents, encoding="utf-8")
    prefix = Path(args.mosquitto_prefix).expanduser().resolve()
    plugins = prefix / "lib64"
    if not (plugins / "mosquitto_acl_file.so").is_file():
        plugins = prefix / "lib"
    env = os.environ | {"LD_LIBRARY_PATH": str(plugins)}
    password_file = output / "broker.passwd"
    write(password_file.name, "".join(f"{name}:{password}\n" for name, password in accounts))
    try:
        subprocess.run([prefix / "bin/mosquitto_passwd", "-U", password_file],
                       env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
    except BaseException:
        password_file.unlink(missing_ok=True)
        raise
    write("broker.acl", f"""user {accounts[0][0]}
topic write orfio/v1/gate/events
topic write orfio/v1/gate/status

user {accounts[1][0]}
topic write orfio/v1/hall/events
topic write orfio/v1/hall/acks
topic write orfio/v1/hall/status
topic read orfio/v1/hall/commands

user orfio-ingest
topic read orfio/v1/gate/events
topic read orfio/v1/gate/status
topic read orfio/v1/hall/status
""")
    write("mosquitto.conf", f"""persistence false
retain_available false
max_packet_size 8192
global_plugin {plugins.as_posix()}/mosquitto_password_file.so
plugin_opt_password_file {password_file.as_posix()}
global_plugin {plugins.as_posix()}/mosquitto_acl_file.so
plugin_opt_acl_file {(output / 'broker.acl').as_posix()}
listener {args.port} {address}
protocol mqtt
accept_protocol_versions 4
listener_allow_anonymous false
max_qos 1
""")
    write("leaf.cnf", f"subjectAltName=IP:127.0.0.1{',' + 'IP:' + address if address != '127.0.0.1' else ''}\nextendedKeyUsage=serverAuth\n")
    commands = (
        ["req", "-x509", "-newkey", "rsa:2048", "-noenc", "-days", "7",
         "-subj", "/CN=Orfio local demo CA", "-addext", "basicConstraints=critical,CA:TRUE,pathlen:0",
         "-addext", "keyUsage=critical,keyCertSign,cRLSign", "-keyout", "ca.key", "-out", "ca.pem"],
        ["req", "-new", "-newkey", "rsa:2048", "-noenc", "-subj", "/CN=Orfio local demo",
         "-keyout", "server.key", "-out", "server.csr"],
        ["x509", "-req", "-in", "server.csr", "-CA", "ca.pem", "-CAkey", "ca.key",
         "-CAcreateserial", "-days", "7", "-extfile", "leaf.cnf", "-out", "server.pem"],
    )
    for command in commands:
        subprocess.run(["openssl", *command], cwd=output, stdout=subprocess.DEVNULL,
                       stderr=subprocess.DEVNULL, check=True)
    (output / "ca.key").unlink()
    db_path = output / "demo.sqlite"
    for task in ("db:init", "db:seed"):
        subprocess.run(["node", ROOT / "packages/db/dist/cli.js", task.split(":")[1], db_path],
                       cwd=ROOT, check=True)
    with sqlite3.connect(db_path) as db:
        db.execute("UPDATE lectures SET starts_at=?, ends_at=? WHERE id='demo-lecture-001'", (utc(begin), utc(end)))
        if uid:
            db.execute("UPDATE students SET rfid_uid=? WHERE id='demo-student-001'", (uid,))
    for role in ("door", "lecturer"):
        (output / role).mkdir(mode=0o700)
    door_port = 18443 if args.loopback_smoke else 8443
    settings = {
        "ORFIO_DASHBOARD_DB_PATH": db_path.as_posix(), "ORFIO_MQTT_URL": f"mqtt://{address}:{args.port}",
        "ORFIO_MQTT_USERNAME": accounts[2][0], "ORFIO_MQTT_PASSWORD": accounts[2][1],
        "ORFIO_GATE_SESSION_ID": gate["ORFIO_DEVICE_ID"], "ORFIO_HEALTH_GATE_ID": gate["ORFIO_DEVICE_ID"],
        "ORFIO_HEALTH_HALL_ID": hall["ORFIO_DEVICE_ID"], "ORFIO_DOOR_ORIGIN": f"https://{address}:{door_port}",
        "ORFIO_DOOR_TLS_CERT": (output / "server.pem").as_posix(),
        "ORFIO_DOOR_TLS_KEY": (output / "server.key").as_posix(),
        "ORFIO_DOOR_RUNTIME_DIR": (output / "door").as_posix(), "ORFIO_LECTURER_PORT": "3443",
        "ORFIO_LECTURER_TLS_CERT": (output / "server.pem").as_posix(),
        "ORFIO_LECTURER_TLS_KEY": (output / "server.key").as_posix(),
        "ORFIO_LECTURER_RUNTIME_DIR": (output / "lecturer").as_posix(), "ORFIO_ASSISTANT_GEMINI": "0",
    }
    write("server.env", "".join(f"{key}={json.dumps(value, ensure_ascii=False)}\n" for key, value in settings.items()))
    if args.loopback_smoke:
        write("synthetic-devices.json", json.dumps({"gate": accounts[0], "hall": accounts[1]}))
    print(f"Prepared {output}. Transfer only ca.pem for browser trust. Keep all other files private.")


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--bind", required=True)
    parser.add_argument("--mosquitto-prefix", required=True)
    parser.add_argument("--name", default="live-demo")
    parser.add_argument("--start", help="ISO 8601 including offset; defaults to five minutes ago")
    parser.add_argument("--end", help="ISO 8601 including offset; defaults to tomorrow")
    parser.add_argument("--port", type=int, default=1883)
    parser.add_argument("--loopback-smoke", action="store_true", help="Create synthetic broker accounts for localhost tests")
    arguments = parser.parse_args()
    if not 1 <= arguments.port <= 65535:
        parser.error("Invalid broker port")
    try:
        setup(arguments)
    except (ValueError, OSError, KeyError, subprocess.CalledProcessError) as exc:
        raise SystemExit(f"Demo preparation stopped. {exc}")
