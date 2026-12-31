#!/bin/bash
# Mount only the locally built image. Do not replace the user's installed app.
set -euo pipefail
cd "$(dirname "$0")/.."
profile=${1:-0.8B}
case "$profile" in
  0.8B|2B) ;;
  *) echo 'Expected 0.8B or 2B' >&2; exit 2 ;;
esac
cd "dist/mac-en-ja-$profile"
name="LiveSub-$profile-arm64.dmg"
shasum -a 256 -c "$name.sha256"
volume=$(mktemp -d "${TMPDIR:-/tmp}/LiveSub.XXXXXXXX")
mounted=false
cleanup() {
  if "$mounted"; then hdiutil detach "$volume"; fi
  if [ -d "$volume" ]; then rmdir "$volume"; fi
}
trap cleanup EXIT
hdiutil attach -readonly -nobrowse -noautoopen -mountpoint "$volume" "$name"
mounted=true
app="$volume/LiveSub.app"
test "$(readlink "$volume/Applications")" = /Applications
codesign --verify --deep --strict --verbose=1 "$app"
for tool in mac-audio-capture llama-server; do
  codesign --verify --strict "$app/Contents/Resources/bin/$tool"
done
test "$(cat "$app/Contents/Resources/licenses/profile.txt")" = "Qwen3.5 $profile"
test -s "$app/Contents/Resources/licenses/SenseVoiceSmall-MODEL_LICENSE.md"
test -s "$app/Contents/Resources/licenses/opencc-js.txt"
test -s "$app/Contents/Resources/licenses/Apache-2.0.txt"
test -s "$app/Contents/Resources/models/sensevoice-ja/model.int8.onnx"
test -s "$app/Contents/Resources/models/sensevoice-ja/tokens.txt"
test -s "$app/Contents/Resources/example-ja.wav"
test ! -e "$app/Contents/Resources/models/sherpa-streaming-zh-en"
test ! -e "$app/Contents/Resources/models/qwen"
cd /
env -i PATH=/usr/bin:/bin HOME="$HOME" TMPDIR="${TMPDIR:-/tmp}" \
  "$app/Contents/MacOS/LiveSub" --livesub-self-test
env -i PATH=/usr/bin:/bin HOME="$HOME" TMPDIR="${TMPDIR:-/tmp}" \
  "$app/Contents/MacOS/LiveSub" --livesub-self-test --japanese
