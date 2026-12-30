"""Independent acoustic timestamps for the pinned three synthetic English pairs."""

import hashlib
import json
import wave
from pathlib import Path

import mlx_whisper
import numpy as np

ROOT = Path(__file__).resolve().parent.parent / "11-optimize"
REVISION = "a4aaeec0636e6fef84abdcbe3544cb2bf7e9f6fb"
MODEL = (
    Path.home()
    / ".cache/huggingface/hub/models--mlx-community--whisper-large-v3-turbo/snapshots"
    / REVISION
)


def main():
    if not MODEL.is_dir():
        raise FileNotFoundError(MODEL)
    clocks = json.loads((ROOT / "results/fixtures.json").read_text())
    result = {}
    for idx, (token, clock) in enumerate(
        zip(["year", "budget", "%"], clocks, strict=True), 1
    ):
        path = ROOT / f"data/pair-{idx}.wav"
        if hashlib.sha256(path.read_bytes()).hexdigest() != clock["sha256"]:
            raise ValueError("Audio differs from the pinned fixture")
        with wave.open(str(path)) as w:
            if (w.getframerate(), w.getsampwidth(), w.getnchannels()) != (16000, 2, 1):
                raise ValueError("Unexpected WAV format")
            pcm = (
                np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").astype(
                    np.float32
                )
                / 32768
            )
        out = mlx_whisper.transcribe(
            pcm,
            path_or_hf_repo=str(MODEL),
            language="en",
            task="transcribe",
            word_timestamps=True,
            temperature=0.0,
            condition_on_previous_text=False,
            verbose=None,
        )
        words = [w for segment in out["segments"] for w in segment["words"]]
        hits = [
            w
            for w in words
            if w["word"].strip().lower().rstrip(".") == token
            and w["end"] * 16000 <= clock["sentence2StartSample"]
        ]
        if len(hits) != 1:
            raise ValueError(f"Ambiguous word alignment for {token}")
        result[f"pair-{idx}"] = {
            "token": token,
            "endMs": round(hits[0]["end"] * 1000),
            "secondMs": clock["sentence2StartSample"] / 16,
            "sha256": clock["sha256"],
        }
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
