#!/bin/bash
set -euo pipefail
label=${1:-retry}
test -s "work/load-retry.cjs"
ids=$(python3 - <<'PY'
import re,json
print(','.join(str(r['id']) for r in map(json.loads,open('results/next-pilot10-2B.jsonl')) if any(re.search('[ァ-ヶー]{3,}',s.get('text','')) for s in r['stages'])))
PY
)
echo "$ids"
for p in 2B 0.8B;do
  log="work/$label-$p.log"
  test ! -e "results/$label-$p.jsonl"
  JA_VERSION=9 LIVESUB_JA_TIMING=1 ELECTRON_RUN_AS_NODE= ../../../node_modules/.bin/electron retry-trial.cjs "$p" "$label" "$ids" >"$log" 2>&1 || { s=$?;tail -15 "$log";exit $s; }
  test $(wc -l <work/$label-$p/replay.jsonl) -eq 7
  cp -n work/$label-$p/replay.jsonl results/$label-$p.jsonl
  tail -8 "$log"
done
