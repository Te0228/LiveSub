#!/bin/bash
set -eu
name=$1
(cd ../../..; node --test scripts/japanese.test.cjs) >work/$name-tests.log 2>&1 || { s=$?; tail -40 work/$name-tests.log; exit $s; }
(cd ../../..; npm run build) >work/$name-build.log 2>&1 || { s=$?; tail -30 work/$name-build.log; exit $s; }
bash snapshot.sh "$name"
bash run.sh development "$name" 9 2B 0.8B
../10-bench/.venv/bin/python -B measure.py development "$name" --write
