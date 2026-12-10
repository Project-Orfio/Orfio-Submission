#!/usr/bin/env python3
"""Expose the private Hall calibration page on this laptop without a login prompt."""
from argparse import ArgumentParser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from ipaddress import IPv4Address
import json
from pathlib import Path
import re
import socket
import subprocess
from threading import Lock

parser = ArgumentParser(description=__doc__)
parser.add_argument("--fallback", help="Current Hall DHCP address if mDNS is unavailable")
args = parser.parse_args()
root = Path(__file__).resolve().parents[1]
header = (root / "firmware/hall-node/include/local_config.h").read_text()
secret = re.search(r'^#define[ \t]+ORFIO_BENCH_OTA_PASSWORD[ \t]+("(?:[^"\\]|\\.)*")$', header, re.M)
if not secret:
    raise SystemExit("Hall dashboard secret is missing from its ignored header")
key = json.loads(secret[1])
origin = "http://127.0.0.1:3080"
exchange = Lock()


class Handler(BaseHTTPRequestHandler):
    def forward(self):
        if self.headers.get("Host") != "127.0.0.1:3080":
            self.send_error(403)
            return
        if self.command == "POST":
            if (self.headers.get("Origin") != origin or self.headers.get("X-Orfio-Bench") != "1"
                    or self.headers.get("Content-Length", "0") != "0"
                    or self.headers.get("Transfer-Encoding")):
                self.send_error(403)
                return
            allowed = re.fullmatch(r"/(?:stop|move\?us=[0-9]{4}|(?:save|light)\?state=(?:on|off))", self.path)
        else:
            allowed = self.path in ("/", "/sample")
        if not allowed:
            self.send_error(404)
            return
        # The ESP32 has one digest challenge slot. Never queue a movement behind polling.
        if not exchange.acquire(blocking=False):
            self.send_error(409, "Hall request already in progress")
            return
        try:
            try:
                hall = socket.gethostbyname("orfio-hall.local")
            except socket.gaierror:
                hall = args.fallback
            if hall is None or not IPv4Address(hall).is_private or IPv4Address(hall).is_loopback:
                raise ValueError("Hall has no private LAN address")
            upstream = subprocess.run(
                ["curl", "--noproxy", "*", "--config", "-", "--digest", "--silent", "--show-error",
                 "--max-time", "3", "--max-filesize", "32000", "--write-out", "\n%{http_code}",
                 "--request", self.command, "--header", "X-Orfio-Bench: 1", "http://" + hall + self.path],
                input=("user = " + json.dumps("orfio:" + key) + "\n").encode(),
                capture_output=True, timeout=4, check=True,
            ).stdout
            payload, _, status = upstream.rpartition(b"\n")
            status = int(status)
        except (OSError, ValueError, subprocess.SubprocessError):
            self.send_error(502, "Hall is unreachable")
            return
        finally:
            exchange.release()
        self.send_response(status)
        self.send_header("Content-Type", {"/": "text/html", "/sample": "application/json"}.get(self.path, "text/plain"))
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Security-Policy", "frame-ancestors 'none'; base-uri 'none'")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(payload)

    do_GET = do_POST = forward


ThreadingHTTPServer(("127.0.0.1", 3080), Handler).serve_forever()
