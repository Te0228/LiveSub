#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
input="${1:?Pass the original recording from player.swift}"
out="${2:-media}"
mkdir -p work "$out"
if [[ -e "$out/livesub-player.mp4" || -e "$out/livesub-player.webp" ]]; then
  echo "Output already exists. Choose a new directory." >&2
  exit 1
fi
frames=$(mktemp -d work/preview.XXXXXXXX)
trap 'rm -f "$frames"/frame-*.png; rmdir "$frames"' EXIT
# Only the playback audio is amplified. Both tracks keep the recording timeline.
ffmpeg -nostdin -loglevel error -i "$input" -map 0:v:0 -map 0:a:0 -map_metadata -1 \
  -vf 'fps=30,scale=1344:-2:flags=lanczos,setsar=1' -c:v libx264 -preset medium \
  -crf 19 -pix_fmt yuv420p -color_primaries bt709 -color_trc bt709 -colorspace bt709 \
  -af 'volume=9dB,afade=t=out:st=15.80:d=0.10' -c:a aac -b:a 128k \
  -movflags +faststart "$out/livesub-player.mp4"
# Start the short preview on a legible caption. Keep original playback speed.
ffmpeg -nostdin -loglevel error -ss 3.6 -t 8.4 -i "$input" -an \
  -vf 'fps=10,scale=840:511:flags=lanczos,setsar=1' "$frames/frame-%03d.png"
img2webp -loop 0 -lossy -q 74 -m 4 -d 100 "$frames"/frame-*.png -o "$out/livesub-player.webp"
