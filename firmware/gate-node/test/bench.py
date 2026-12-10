#!/usr/bin/env python3
"""Read-only USB bench dashboard. Synthetic counters never mix with USB trials."""

import argparse
import curses
from dataclasses import dataclass, asdict
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import stat
import termios
import time
import tty

PREFIX = b"ORFIO_BENCH,1,"
FIELDS = ("mask", "uptime", "reader", "taps", "held", "errors",
          "s1", "valid1", "zone1", "time1", "s2", "valid2", "zone2", "time2",
          "skew", "gap", "phase", "entries", "exits", "invalid")
COUNTS = ("taps", "held", "errors", "entries", "exits", "invalid")
PHASES = ("unarmed", "idle", "first only", "both", "second only")
ZONES = ("unknown", "clear", "occupied")
READY_FOR = 1.5
STAGES = ("Bare board or RFID only", "S1 only", "S2 only", "Both ultrasonic sensors")


def parse(line):
    if len(line) > 320 or not line.startswith(PREFIX):
        return None
    values = line[len(PREFIX):].split(b",")
    if len(values) != len(FIELDS) or any(not item.isdigit() for item in values):
        return None
    row = dict(zip(FIELDS, map(int, values)))
    if any(value >= 2**64 for value in row.values()):
        return None
    if row["mask"] > 3 or row["phase"] >= len(PHASES):
        return None
    for key, limit in (("reader", 1), ("valid1", 1), ("valid2", 1), ("zone1", 2), ("zone2", 2)):
        if row[key] > limit:
            return None
    return row


class SerialReader:
    def __init__(self, path):
        self.path = path
        self.fd = None
        self.buffer = b""
        self.settings = None

    def connect(self):
        self.close()
        fd = os.open(self.path, os.O_RDONLY | os.O_NOCTTY | os.O_NONBLOCK)
        try:
            if not stat.S_ISCHR(os.fstat(fd).st_mode):
                raise ValueError("Select a serial character device")
            original = termios.tcgetattr(fd)
            config = termios.tcgetattr(fd)
            tty.cfmakeraw(config)
            config[4] = config[5] = termios.B115200
            config[2] |= termios.CLOCAL | termios.CREAD
            config[2] &= ~termios.HUPCL
            termios.tcsetattr(fd, termios.TCSANOW, config)
        except (ValueError, OSError, termios.error):
            os.close(fd)
            raise
        self.fd, self.settings = fd, original

    def close(self):
        if self.fd is not None:
            try:
                termios.tcsetattr(self.fd, termios.TCSANOW, self.settings)
            except (OSError, termios.error):
                pass
            os.close(self.fd)
        self.fd, self.settings, self.buffer = None, None, b""

    def read(self):
        if self.fd is None:
            return []
        try:
            data = os.read(self.fd, 4096)
        except BlockingIOError:
            return []
        if not data:
            raise OSError("Serial device closed")
        lines = (self.buffer + data).split(b"\n")
        self.buffer = lines.pop()
        if len(self.buffer) > 320:
            self.buffer = b""
        return [row for line in lines if (row := parse(line.rstrip(b"\r"))) is not None]


@dataclass
class Trial:
    label: str
    expected: str
    started: dict
    observed: dict | None = None
    result: str = "pending"


class Bench:
    def __init__(self, synthetic):
        self.source = "synthetic" if synthetic else "USB"
        self.row = None
        self.last_at = None
        self.trial = None
        self.results = []

    def fresh(self, now):
        return self.last_at is not None and now - self.last_at < READY_FOR

    def invalidate(self, reason):
        if self.trial:
            self.trial.result = reason
            self.results.append(self.trial)
            self.trial = None

    def receive(self, row, now):
        if self.row and (not self.fresh(now) or row["mask"] != self.row["mask"] or
                         row["uptime"] < self.row["uptime"] or
                         any(row[key] < self.row[key] for key in COUNTS)):
            self.invalidate("invalidated: reset or telemetry gap")
        self.row, self.last_at = row, now

    def start(self, expected, label, now):
        if self.trial or not self.fresh(now):
            return "Need fresh telemetry and no active trial."
        if self.row["mask"] != 3:
            return "Passage trials require both sensors enabled."
        if self.row["phase"] != 1 or any(
                not self.row[f"valid{index}"] or self.row[f"zone{index}"] != 1 for index in (1, 2)):
            return "Start with two valid clear zones and the direction machine idle."
        self.trial = Trial(label or f"Trial {len(self.results) + 1}", expected, self.row.copy())
        return "Trial started. Cross, let both zones clear, then enter end."

    def end(self, now):
        if not self.trial:
            return "No active trial."
        if not self.fresh(now):
            self.invalidate("invalidated: telemetry gap")
            return "Trial invalidated by telemetry gap."
        trial = self.trial
        trial.observed = {key: self.row[key] - trial.started[key] for key in COUNTS}
        expected = (int(trial.expected == "entry"), int(trial.expected == "exit"))
        trial.result = "pass" if (trial.observed["entries"], trial.observed["exits"]) == expected else "fail"
        self.results.append(trial)
        self.trial = None
        return f"{trial.result.upper()}: expected {trial.expected}, observed " \
            f"{trial.observed['entries']} entry / {trial.observed['exits']} exit."

    def export(self, path):
        with path.open("x", encoding="utf-8") as output:
            json.dump({"source": self.source, "exported_at": datetime.now(timezone.utc).isoformat(),
                       "trials": [asdict(trial) for trial in self.results]}, output, indent=2)
            output.write("\n")


def sensor_line(row, index):
    if not row["mask"] & (1 << (index - 1)):
        return f"S{index}  disabled"
    distance = row[f"s{index}"]
    zone = ZONES[row[f"zone{index}"]]
    if not row[f"valid{index}"]:
        return f"S{index}  invalid echo ({distance} mm computed)  zone {zone}"
    bar = "#" * min(30, (distance + 49) // 50)
    age = row["uptime"] - row[f"time{index}"]
    return f"S{index}  {distance:4} mm  {zone:8}  {age:4} ms ago  |{bar:30}|"


def dashboard(screen, path):
    serial = SerialReader(path) if path else None
    bench = Bench(synthetic=serial is None)
    simulated = dict.fromkeys(FIELDS, 0)
    simulated.update(mask=3, reader=1, s1=1200, s2=1200, valid1=1, valid2=1,
                     zone1=1, zone2=1, phase=1, skew=65, gap=130)
    started = time.monotonic()
    char_buffer = ""
    message = "Enter connect to start reading the selected USB port." if serial else "Enter a synthetic sample."
    screen.timeout(100)
    try:
        while True:
            now = time.monotonic()
            if serial:
                try:
                    for row in serial.read():
                        bench.receive(row, now)
                except OSError:
                    serial.close()
                    bench.invalidate("invalidated: USB disconnected")
                    bench.last_at = None
                    message = "USB disconnected. Reconnect the same board and enter connect."
            else:
                simulated["uptime"] = int((now - started) * 1000)
                simulated["time1"] = simulated["time2"] = simulated["uptime"]
                bench.receive(simulated.copy(), now)
            if not bench.fresh(now):
                bench.invalidate("invalidated: telemetry gap")
            if not serial:
                connection = "SYNTHETIC — no board connected"
            elif serial.fd is None:
                connection = "USB DISCONNECTED"
            elif bench.fresh(now):
                connection = "USB LIVE"
            else:
                connection = "USB open — awaiting diagnostic frames"

            lines = [f"ORFIO GATE BENCH    {connection}", ""]
            if bench.fresh(now):
                row = bench.row
                lines += [f"Stage: {STAGES[row['mask']]}", sensor_line(row, 1), sensor_line(row, 2),
                          f"Direction {PHASES[row['phase']]}  |  skew {row['skew']} ms  gap {row['gap']} ms",
                          f"Passages  entry {row['entries']}  exit {row['exits']}  invalid pairs {row['invalid']}",
                          f"RFID {'initialized' if row['reader'] else 'probe failed'}  |  "
                          f"taps {row['taps']}  held polls {row['held']}  read errors {row['errors']}"]
            else:
                lines.append("No current readings.")
            lines += ["", f"Completed trials: {len(bench.results)}"]
            if bench.trial:
                lines.append(f"Active: {bench.trial.label} — expected {bench.trial.expected}")
            elif bench.results:
                trial = bench.results[-1]
                lines.append(f"Last: {trial.label} — expected {trial.expected} — {trial.result}")
            lines += ["", "connect | disconnect | start entry/exit/none [label] | end | export PATH | quit"]
            if not serial:
                lines.append("Synthetic controls: sample entry/exit/tap/hold/error")
            lines += [message, "> " + char_buffer]
            screen.erase()
            height, width = screen.getmaxyx()
            for index, line in enumerate(lines[-height:]):
                screen.addnstr(index, 0, line, max(0, width - 1))
            screen.refresh()
            try:
                key = screen.get_wch()
            except curses.error:
                continue
            if key in ("\n", "\r"):
                command, _, argument = char_buffer.strip().partition(" ")
                char_buffer = ""
                mode, _, label = argument.strip().partition(" ")
                try:
                    if command == "quit":
                        return
                    if command == "connect" and serial:
                        bench.invalidate("invalidated: USB reconnected")
                        bench.last_at = None
                        serial.connect()
                        message = "USB open. Waiting for a diagnostic frame."
                    elif command == "disconnect" and serial:
                        bench.invalidate("invalidated: USB disconnected")
                        bench.last_at = None
                        serial.close()
                        message = "USB closed."
                    elif command == "start" and mode in ("entry", "exit", "none"):
                        message = bench.start(mode, label, now)
                    elif command == "end":
                        message = bench.end(now)
                    elif command == "export" and argument:
                        bench.export(Path(argument))
                        message = "Trial results exported."
                    elif command == "sample" and not serial and mode in ("entry", "exit", "tap", "hold", "error"):
                        simulated[{"entry": "entries", "exit": "exits", "tap": "taps",
                                   "hold": "held", "error": "errors"}[mode]] += 1
                        message = "Synthetic sample recorded."
                    else:
                        message = "Unknown command or missing argument."
                except PermissionError:
                    message = "Access denied. Check the selected USB node permissions or export directory."
                except (OSError, ValueError, termios.error):
                    message = "Operation failed. Check the serial path, permissions, or export path."
            elif key in (curses.KEY_BACKSPACE, "\b", "\x7f"):
                char_buffer = char_buffer[:-1]
            elif isinstance(key, str) and key.isprintable() and len(char_buffer) < 240:
                char_buffer += key
    finally:
        if serial:
            serial.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group(required=True)
    modes.add_argument("--port", help="Explicit Linux USB serial node or by-id link")
    modes.add_argument("--synthetic", action="store_true", help="Interactive synthetic samples")
    curses.wrapper(dashboard, parser.parse_args().port)


if __name__ == "__main__":
    main()
