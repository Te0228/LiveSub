#!/bin/bash
# Run from 20-streaming, in a clean checkout with npm dependencies installed.
# Reconstruct historical builds in a scratch directory, never over the working tree.
set -eu
here="$PWD"
app="$(cd ../../.. && pwd)"
old="$here/../18-japanese-latency/work"
mkdir -p "$old" work
for path in "$old"/{baseline-main,baseline-out,load-base.cjs} work/before-out;do
  if [ -e "$path" ];then echo "Refusing to replace $path" >&2; exit 1;fi
done
scratch=$(mktemp -d "$here/work/reconstruct.XXXXXXXX")
cp -R "$app/src" "$scratch/"
cp "$app"/{electron.vite.config.ts,package.json,tsconfig*.json} "$scratch/"
for file in postcss.config.js tailwind.config.js;do
  if [ -f "$app/$file" ];then cp "$app/$file" "$scratch/";fi
done
ln -s "$app/node_modules" "$scratch/node_modules"
(
 cd "$scratch"
 patch -f -p1 < "$here/results/restore-pilot14.patch"
 npm run build
 cp -R out "$here/work/before-out"
 patch -f -p1 < "$here/../19-japanese-first/results/restore-seven.patch"
 npm run build
 cp -R src/main "$old/baseline-main"
 cp -R out "$old/baseline-out"
 cp "$here/load-base.cjs" "$old/load-base.cjs"
)
