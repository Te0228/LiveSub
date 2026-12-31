#!/bin/bash
set -eu
test ! -f results/freeze.sha256
{ find ../../../src/main ../../../src/renderer/overlay ../../../out ../18-japanese-latency/work/{baseline-main,baseline-out} -type f | LC_ALL=C sort |
  while read -r file; do shasum -a 256 "$file"; done
  shasum -a 256 trial.cjs sample.py onsets.cjs PROTOCOL.md bench.sh results/blind-{wav,onset}.json ../18-japanese-latency/work/load-base.cjs ../19-japanese-first/REVIEW.md ../14-metrics/trace.cjs ../17-japanese-speed/stages.cjs; } >results/freeze.sha256
