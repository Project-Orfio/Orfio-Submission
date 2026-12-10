#!/usr/bin/env bash
set -euo pipefail

gate_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
repo_dir="$(cd -- "$gate_dir/../.." && pwd)"
work_dir="$(mktemp -d "${TMPDIR:-/tmp}/orfio-gate-tests.XXXXXX")"
trap 'rm -rf -- "$work_dir"' EXIT

"${CXX:-c++}" -std=c++11 -Wall -Wextra -Werror -pedantic -I "$gate_dir/lib/gate" \
  "$gate_dir/lib/gate/gate.cpp" "$gate_dir/test/host.cpp" -o "$work_dir/test-gate"
"$work_dir/test-gate" > "$work_dir/frames.tsv"
pnpm --dir "$repo_dir" --filter @orfio/contracts build
node "$gate_dir/test/verify-wire.mjs" "$work_dir/frames.tsv"

"${CXX:-c++}" -std=c++11 -Wall -Wextra -Werror -pedantic -I "$gate_dir/lib/gate" -I "$gate_dir/src" \
  "$gate_dir/test/bench-frame.cpp" -o "$work_dir/bench-frame"
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s "$gate_dir/test" -p test_bench.py
"$work_dir/bench-frame" | PYTHONDONTWRITEBYTECODE=1 PYTHONPATH="$gate_dir/test" python3 -c '
import sys
from bench import parse

row = parse(sys.stdin.buffer.readline().rstrip())
assert row and row["taps"] == 1 and row["s1"] == 555 and row["valid1"] == 1
print("Native bench telemetry formats and parses correctly")
'
