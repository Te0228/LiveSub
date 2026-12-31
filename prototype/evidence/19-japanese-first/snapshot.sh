#!/bin/bash
set -eu
name=$1
test ! -d "work/$name-main"
cp -R ../../../src/main "work/$name-main"
cp -R ../../../src/renderer/overlay "work/$name-overlay"
(
cd ../../..
find src/main src/renderer/overlay out/preload out/renderer -type f | LC_ALL=C sort | while read -r file; do shasum -a 256 "$file"; done
shasum -a 256 out/main/index.js prototype/evidence/19-japanese-first/{split.json,choose.py,measure.py,onset.cjs,trial.cjs,run.sh}
) >"results/$name.sha256"
