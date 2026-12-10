#!/usr/bin/env python3
"""Upload a locally built Orfio image via OTA using the already-saved key."""
import argparse
import json
import os
from pathlib import Path
import re
import runpy
import socket
import subprocess
import sys

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("board", choices=("gate", "hall"))
parser.add_argument("--ip", help="DHCP address if .local discovery is unavailable")
args = parser.parse_args()
root = Path.cwd().resolve() if __file__ == "<stdin>" else Path(__file__).resolve().parents[1]
project = root / "firmware" / (args.board + "-node")
header = project / "include/local_config.h"
fields = dict(re.findall(r'^#define[ \t]+(ORFIO_[A-Z_0-9]+)[ \t]+("(?:[^"\\]|\\.)*")$', header.read_text(), re.M))
password = json.loads(fields["ORFIO_BENCH_OTA_PASSWORD"])
ip = socket.gethostbyname(args.ip or "orfio-" + args.board + ".local")
core = Path.home() / ".local/share/orfio-fedora/pio-core"
pio = Path.home() / ".local/share/orfio-fedora/platformio-6.2.0/bin/pio"
tool = core / "packages/framework-arduinoespressif32/tools/espota.py"
if not tool.is_file():
    raise SystemExit("OTA uploader missing.")
subprocess.run([str(pio), "run", "-d", str(project), "-e", "esp32dev"],
               env=os.environ | {"PLATFORMIO_CORE_DIR": str(core)}, check=True)
firmware = project / ".pio/build/esp32dev/firmware.bin"
sys.argv = [str(tool), "-i", ip, "-p", "3232", "-a", password, "-f", str(firmware), "-r"]
runpy.run_path(str(tool), run_name="__main__")
