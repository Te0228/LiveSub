"""Generate the three synthetic timing fixtures locally on macOS."""

import array
import hashlib
import json
import subprocess
import tempfile
import wave
from pathlib import Path

CASES = [
    ("The ocean is getting warmer every year.", "Many whales are moving north."),
    ("We did not approve the new budget.", "The next meeting is on Friday."),
    (
        "Our sales increased by fifteen percent last year.",
        "This year we expect slower growth.",
    ),
]
data = Path(__file__).resolve().parent / "data"
data.mkdir(exist_ok=True)


def synthesize(text):
    with tempfile.TemporaryDirectory() as tmp:
        file = Path(tmp) / "voice.aiff"
        subprocess.run(
            ["say", "-v", "Samantha", "-r", "165", "-o", file, text], check=True
        )
        pcm = subprocess.check_output(
            [
                "ffmpeg",
                "-nostdin",
                "-loglevel",
                "error",
                "-i",
                file,
                "-ac",
                "1",
                "-ar",
                "16000",
                "-f",
                "f32le",
                "-",
            ]
        )
    raw = array.array("f", pcm)
    begin = next(i for i, f in enumerate(raw) if abs(f) >= 0.00316)
    end = len(raw) - next(i for i, f in enumerate(reversed(raw)) if abs(f) >= 0.00316)
    return raw[begin:end].tolist()


clock = []
for i, (a, b) in enumerate(CASES, 1):
    first = synthesize(a) + [0.0] * 2880
    pair = first + synthesize(b)
    path = data / f"pair-{i}.wav"
    with wave.open(str(path), "wb") as out:
        out.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
        out.writeframes(
            array.array(
                "h",
                [
                    min(32767, max(-32768, round(x * 32768)))
                    for x in pair + [0.0] * 48000
                ],
            ).tobytes()
        )
    clock.append(
        dict(
            sentence2StartSample=len(first),
            sentence2EndSample=len(pair),
            sha256=hashlib.sha256(path.read_bytes()).hexdigest(),
        )
    )
(data / "clock.json").write_text(json.dumps(clock, indent=2) + "\n")
