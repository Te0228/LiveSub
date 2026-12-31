#!/bin/bash
set -eu
group=$1; label=$2; version=$3; shift 3
ids=$(node -p "require('./split.json')['$group'].join(',')")
mkdir -p work results
for profile in "$@";do
 tag="$group-$label"
 log="work/$tag-$profile.log"
 test ! -e "results/$tag-$profile.jsonl"
 echo "$(date) $group $label $profile"
 JA_VERSION=$version LIVESUB_JA_TIMING=1 ELECTRON_RUN_AS_NODE= ../../../node_modules/.bin/electron trial.cjs "$profile" "$tag" "$ids" >"$log" 2>&1 || { s=$?;tail -15 "$log";exit $s; }
 test "$(wc -l <"work/$tag-$profile/replay.jsonl")" -eq "$(node -p "require('./split.json')['$group'].length")"
 cp -n "work/$tag-$profile/replay.jsonl" "results/$tag-$profile.jsonl"
 date
done
