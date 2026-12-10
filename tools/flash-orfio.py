#!/usr/bin/env python3
"""Identify an Orfio USB bridge and optionally upload using the current PlatformIO."""
import argparse
import os
from pathlib import Path
import subprocess
import sys

from serial.tools.list_ports import comports

IDS = {"gate": (0x1A86, 0x7523), "hall": (0x10C4, 0xEA60)}
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("board", choices=IDS)
parser.add_argument("--upload", action="store_true")
args = parser.parse_args()
vid, pid = IDS[args.board]
ports = [port.device for port in comports() if (port.vid, port.pid) == (vid, pid)]
if len(ports) != 1:
    raise SystemExit(f"Expected one {args.board} USB bridge {vid:04x}:{pid:04x}; found {len(ports)}")
device = ports[0]
print(f"{args.board}: {device} ({vid:04x}:{pid:04x})", flush=True)
if args.upload:
    if os.name != "nt" and not os.access(device, os.R_OK | os.W_OK):
        raise SystemExit("Local account lacks serial read/write access")
    project = Path(__file__).resolve().parents[1] / "firmware" / f"{args.board}-node"
    if not (project / "include/local_config.h").is_file():
        raise SystemExit("Configure the ignored local header before uploading")
    pio = Path(sys.executable).with_name("pio.exe" if os.name == "nt" else "pio")
    if not pio.is_file():
        raise SystemExit("Run this script with the PlatformIO environment's Python")
    subprocess.run([pio, "run", "-d", project, "-e", "esp32dev",
                    "-t", "upload", "--upload-port", device], check=True)
