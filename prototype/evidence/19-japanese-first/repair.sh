#!/bin/bash
set -euo pipefail
for profile in 0.8B 2B;do
 tag=repair-$1
 log="work/$tag-$profile.log"
 test ! -e "results/$tag-$profile.jsonl"
 date;echo "$tag $profile"
 JA_VERSION=9 LIVESUB_JA_TIMING=1 ELECTRON_RUN_AS_NODE= ../../../node_modules/.bin/electron unheard-whole.cjs "$profile" "$tag" 1733,1746 >"$log" 2>&1 || { s=$?;tail -12 "$log";exit $s; }
 test "$(wc -l <"work/$tag-$profile/replay.jsonl")" -eq 2
 cp -n "work/$tag-$profile/replay.jsonl" "results/$tag-$profile.jsonl"
done
date
