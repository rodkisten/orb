#!/usr/bin/env bash
set -Eeuo pipefail

API=$(realpath -- "${1:?API directory required}")
REPORT=$(realpath -- "${2:?Report directory required}")

SUITES=(
  capture-relay-regression
  capture-relay-circuit-regression
)

PIDS=()

for suite in "${SUITES[@]}"; do
  test -f "$API/tests/$suite.py"
done

for suite in "${SUITES[@]}"; do
  python3 "$API/tests/$suite.py" \
    > "$REPORT/$suite.log" 2>&1 &

  PIDS+=("$!")
done

STATUS=0

for index in "${!SUITES[@]}"; do
  suite=${SUITES[$index]}

  if wait "${PIDS[$index]}"; then
    echo "PASS: $suite"
  else
    echo "FAIL: $suite"
    tail -n 60 "$REPORT/$suite.log"
    STATUS=1
  fi
done

(( STATUS == 0 )) || exit "$STATUS"

python3 - "$REPORT" "${SUITES[@]}" <<'PYTHON'
from pathlib import Path
import re
import sys

report = Path(sys.argv[1])
total = 0

for suite in sys.argv[2:]:
    output = (report / f"{suite}.log").read_text()
    match = re.search(r"Ran (\d+) tests? in", output)

    assert match, f"Missing test count: {suite}"
    assert re.search(r"^OK\s*$", output, re.M), suite
    assert not re.search(r"\bskipped[= ]", output), suite

    count = int(match.group(1))
    assert count > 0

    total += count

    print(f"PASS: {suite}: {count}/{count}")

print(f"DURABLE SQL TESTS: {total}/{total}")
PYTHON
