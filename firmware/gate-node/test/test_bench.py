import json
import os
from pathlib import Path
import pty
import tempfile
import unittest

from bench import Bench, FIELDS, PREFIX, SerialReader, parse


def frame(**values):
    return dict.fromkeys(FIELDS, 0) | {"mask": 3, "phase": 1, "valid1": 1, "valid2": 1, "zone1": 1, "zone2": 1} | values


class BenchTest(unittest.TestCase):
    def test_parse(self):
        expected = frame(uptime=250, taps=1, s1=555, valid1=1, zone1=2)
        serial = PREFIX + b",".join(str(expected[key]).encode() for key in FIELDS)
        self.assertEqual(parse(serial), expected)
        for malformed in (b"boot log", serial + b",123", serial.replace(b"250", b"-1"), b"x" * 321):
            self.assertIsNone(parse(malformed))

    def test_serial_fragment_and_explicit_disconnect(self):
        master, slave = pty.openpty()
        tty = SerialReader(os.ttyname(slave))
        try:
            tty.connect()
            serial = PREFIX + b",".join(str(value).encode() for value in frame().values())
            os.write(master, b"irrelevant\r\n" + serial[:10])
            self.assertEqual(tty.read(), [])
            os.write(master, serial[10:] + b"\r\n")
            self.assertEqual(tty.read(), [frame()])
            os.close(master)
            master = None
            with self.assertRaises(OSError):
                tty.read()
            tty.close()
            self.assertEqual(tty.read(), [])
        finally:
            tty.close()
            if master is not None:
                os.close(master)
            os.close(slave)

    def test_pass_fail_and_marked_export(self):
        bench = Bench(synthetic=True)
        bench.receive(frame(), 0)
        bench.start("entry", "A", 0)
        bench.receive(frame(uptime=250, entries=1), .25)
        self.assertTrue(bench.end(.25).startswith("PASS"))
        bench.start("exit", "B", .25)
        bench.receive(frame(uptime=500, entries=2), .5)
        self.assertTrue(bench.end(.5).startswith("FAIL"))
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "trials.json"
            bench.export(path)
            payload = json.loads(path.read_text())
            self.assertEqual(payload["source"], "synthetic")
            self.assertEqual([x["result"] for x in payload["trials"]], ["pass", "fail"])
            with self.assertRaises(FileExistsError):
                bench.export(path)

    def test_stale_and_reset_do_not_pass(self):
        bench = Bench(synthetic=False)
        bench.receive(frame(uptime=750), 0)
        bench.start("entry", "reset", 0)
        bench.receive(frame(uptime=1, entries=1), .25)
        self.assertIn("reset", bench.results[0].result)
        bench.start("none", "gap", .25)
        self.assertIn("invalidated", bench.end(2))
        self.assertIsNone(bench.results[1].observed)
        bench.receive(frame(mask=1), 3)
        self.assertIn("both sensors", bench.start("none", "", 3))


if __name__ == "__main__":
    unittest.main()
