#!/bin/bash
# Lock the source, sample IDs, measurement code and both baselines before the comparison.
set -eu
group=$1
label=$2
path="results/$label.sha256"
test ! -e "results/$group-$label.lock"
(cd ../../..; shasum -a 256 -c "prototype/evidence/19-japanese-first/$path" >"prototype/evidence/19-japanese-first/work/$group-$label-check.log")
shasum -a 256 "$path" split.json "$0" "results/$group-onset.json" results/"$group"-seven-*.jsonl results/"$group"-eight-*.jsonl >"results/$group-$label.lock"
date
bash run.sh "$group" "$label" 9 2B 0.8B
shasum -a 256 -c "results/$group-$label.lock"
(cd ../../..; shasum -a 256 -c "prototype/evidence/19-japanese-first/$path" >>"prototype/evidence/19-japanese-first/work/$group-$label-check.log")
../10-bench/.venv/bin/python -B measure.py "$group" "$label" --write
