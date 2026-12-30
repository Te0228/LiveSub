"""Estimate recording-relative onset offsets for the FLEURS evaluation only.

Run ../10-bench/.venv/bin/python onset.py from this directory.
"""

import json
import struct
from pathlib import Path

import numpy as np


HERE = Path(__file__).resolve().parent
CORPUS = HERE.parent / "10-bench" / "fleurs"
MANIFEST = CORPUS / "data" / "manifest.jsonl"
OUTPUT = HERE / "data" / "onsets.json"
SAMPLE_RATE = 16_000
FRAME_MS = 20
FRAME_SAMPLES = SAMPLE_RATE * FRAME_MS // 1000
NOISE_WINDOW_FRAMES = 500 // FRAME_MS


def read_samples(path: Path) -> np.ndarray:
    """Read the manifest's mono, 16 kHz IEEE Float32 WAV format."""
    wav = path.read_bytes()
    if wav[:4] != b"RIFF" or wav[8:12] != b"WAVE":
        raise ValueError(f"Not a RIFF/WAVE file: {path}")

    file_format = None
    samples = None
    offset = 12
    while offset + 8 <= len(wav):
        tag, size = struct.unpack_from("<4sI", wav, offset)
        offset += 8
        if offset + size > len(wav):
            raise ValueError(f"Truncated WAV chunk: {path}")
        if tag == b"fmt " and size >= 16:
            file_format = struct.unpack_from("<HHIIHH", wav, offset)
        elif tag == b"data" and size % 4 == 0:
            samples = np.frombuffer(wav, dtype="<f4", count=size // 4, offset=offset)
        offset += size + size % 2

    if file_format != (3, 1, SAMPLE_RATE, SAMPLE_RATE * 4, 4, 32) or samples is None:
        raise ValueError(f"Unexpected WAV format or missing samples: {path}")
    if not np.isfinite(samples).all():
        raise ValueError(f"Non-finite WAV samples: {path}")
    return samples


def estimate_onset_ms(samples: np.ndarray) -> int:
    """Return the start of the first three consecutive above-threshold frames."""
    frame_count = len(samples) // FRAME_SAMPLES
    if frame_count < 3:
        raise ValueError("Recording shorter than 60 ms")
    frames = samples[: frame_count * FRAME_SAMPLES].reshape(frame_count, FRAME_SAMPLES)
    rms = np.sqrt(np.mean(np.square(frames, dtype=np.float64), axis=1))

    reference_rms = np.percentile(rms, 95)
    noise_rms = np.percentile(rms[:NOISE_WINDOW_FRAMES], 20)
    # Cap the noise adjustment in case the opening window already contains speech.
    threshold = max(
        0.0001, 0.035 * reference_rms, min(4 * noise_rms, 0.25 * reference_rms)
    )
    active = rms >= threshold
    runs = np.flatnonzero(active[:-2] & active[1:-1] & active[2:])
    if runs.size == 0:
        raise ValueError("No three consecutive frames meet the RMS threshold")
    return int(runs[0]) * FRAME_MS


def summarize(name: str, onsets: dict[str, int]) -> None:
    values = list(onsets.values())
    p10, p50, p90, p95 = np.percentile(values, [10, 50, 90, 95])
    early = [(key, ms) for key, ms in onsets.items() if ms < 60]
    late = [(key, ms) for key, ms in onsets.items() if ms > 1500]
    print(
        f"{name}: n={len(values)}, min={min(values)}, p10={p10:g}, p50={p50:g}, "
        f"p90={p90:g}, p95={p95:g}, max={max(values)} ms"
    )
    print(f"  under 60 ms ({len(early)}): {early}")
    print(f"  over 1500 ms ({len(late)}): {late}")


def main() -> None:
    records = [
        json.loads(line) for line in MANIFEST.read_text(encoding="utf-8").splitlines()
    ]
    ids = [str(record["id"]) for record in records]
    if len(ids) != 349 or len(set(ids)) != len(ids):
        raise ValueError("Expected 349 distinct recording IDs")

    onsets = {}
    for key, record in zip(ids, records, strict=True):
        path = CORPUS / record["wav"]
        try:
            onsets[key] = estimate_onset_ms(read_samples(path))
        except ValueError as exc:
            raise ValueError(f"Recording {key} ({path.name}): {exc}") from exc

    OUTPUT.parent.mkdir(exist_ok=True)
    OUTPUT.write_text(json.dumps(onsets, indent=2) + "\n", encoding="utf-8")
    summarize("All", onsets)
    summarize("First 50", {key: onsets[key] for key in ids[:50]})
    summarize("Remaining 299", {key: onsets[key] for key in ids[50:]})


if __name__ == "__main__":
    main()
