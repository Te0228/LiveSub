#!/usr/bin/env python3
"""Build the English-to-Simplified-Chinese FLEURS test manifest."""

import argparse
import hashlib
import json
import re
import struct
import subprocess
import tarfile
from pathlib import Path


ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
REVISION = "70bb2e84b976b7e960aa89f1c648e09c59f894dd"
DISK_LIMIT = 600_000_000
ARTIFACTS = {
    "en_us-test.tsv": (
        "data/en_us/test.tsv",
        367864,
        "74c046239374deeb60fa63f258f907388093a32bcaa3140965f70ef05c79f7ca",
    ),
    "cmn_hans_cn-test.tsv": (
        "data/cmn_hans_cn/test.tsv",
        491487,
        "5734461648f816181d7dab5fc79204b18c4b9bc2cd5138225b25c72d18385d21",
    ),
    "en_us-test.tar.gz": (
        "data/en_us/audio/test.tar.gz",
        289851356,
        "d9c2e37b41aacd41bc283554a0a82b5476b36887049774ecb2819dcaaa55a356",
    ),
}


def check_source(path, size, sha256):
    with path.open("rb") as source:
        if path.stat().st_size != size or hashlib.file_digest(source, "sha256").hexdigest() != sha256:
            raise ValueError(f"Source size or SHA-256 does not match: {path}")


def read_source(filename, base_url):
    path = DATA / filename
    remote, size, sha256 = ARTIFACTS[filename]
    if path.exists() or base_url is None:
        check_source(path, size, sha256)
        return path

    temporary = path.with_suffix(path.suffix + ".part")
    subprocess.run(
        [
            "curl", "-fsSL", "--retry", "2", "--connect-timeout", "15", "--max-time", "600",
            "--max-filesize", str(size), "-o", str(temporary),
            f"{base_url}/datasets/google/fleurs/resolve/{REVISION}/{remote}",
        ],
        check=True,
    )
    check_source(temporary, size, sha256)
    temporary.replace(path)
    return path


def read_tsv(path):
    references = {}
    recordings = {}
    with path.open(encoding="utf-8") as source:
        for index, line in enumerate(source):
            identifier, filename, transcript, _, _, sample_count, _ = line.rstrip("\r\n").split("\t")
            identifier = int(identifier)
            if not transcript or references.setdefault(identifier, transcript) != transcript:
                raise ValueError(f"Missing or conflicting reference in {path.name} for ID {identifier}")
            if filename in recordings or re.fullmatch(r"[0-9]+\.wav", filename) is None:
                raise ValueError(f"Unexpected or duplicate recording name in {path.name}: {filename}")
            recordings[filename] = (index, identifier, int(sample_count))
    return references, recordings


def is_fleurs_wav(wav, sample_count):
    if len(wav) < 12 or wav[:4] != b"RIFF" or wav[8:12] != b"WAVE":
        return False
    if struct.unpack_from("<I", wav, 4)[0] + 8 != len(wav):
        return False
    audio_format = None
    audio_size = None
    offset = 12
    while offset + 8 <= len(wav):
        chunk, size = struct.unpack_from("<4sI", wav, offset)
        payload = offset + 8
        offset = payload + size + size % 2
        if offset > len(wav):
            return False
        if chunk == b"fmt " and size >= 16:
            audio_format = struct.unpack_from("<HHIIHH", wav, payload)
        if chunk == b"data":
            audio_size = size
    return (
        offset == len(wav)
        and audio_format == (3, 1, 16000, 64000, 4, 32)
        and sample_count > 0
        and audio_size == sample_count * 4
    )


def select_audio(archive, samples, parallel_ids):
    selected = {}
    seen = set()
    invalid = []
    voice_dir = DATA / "audio"
    voice_dir.mkdir(exist_ok=True)
    disk_bytes = sum(path.stat().st_size for path in DATA.rglob("*") if path.is_file())
    peak_disk_bytes = disk_bytes
    with tarfile.open(archive, "r|gz") as source:
        for member in source:
            filename = Path(member.name).name
            if not member.isfile() or filename not in samples:
                continue
            if filename in seen:
                raise ValueError(f"Archive contains duplicate WAV {filename}")
            seen.add(filename)
            index, identifier, sample_count = samples[filename]
            if identifier not in parallel_ids:
                continue
            previous = selected.get(identifier)
            if previous is not None and previous[0] < index:
                continue
            with source.extractfile(member) as recording:
                wav = recording.read()
            if not is_fleurs_wav(wav, sample_count):
                invalid.append(filename)
                continue
            path = voice_dir / filename
            old_size = path.stat().st_size if path.exists() else 0
            if disk_bytes + len(wav) - old_size > DISK_LIMIT:
                raise ValueError("FLEURS data would exceed the 600 MB disk limit")
            if previous is not None:
                previous_path = previous[1]
                disk_bytes -= previous_path.stat().st_size
                previous_path.unlink()
            path.write_bytes(wav)
            selected[identifier] = (index, path, sample_count)
            disk_bytes += len(wav) - old_size
            peak_disk_bytes = max(disk_bytes, peak_disk_bytes)
    return selected, sorted(samples.keys() - seen), invalid, peak_disk_bytes


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--download", action="store_true", help="download any absent inputs")
    parser.add_argument("--base-url", default="https://huggingface.co")
    args = parser.parse_args()
    base_url = args.base_url.rstrip("/") if args.download else None
    DATA.mkdir(exist_ok=True)
    english, samples = read_tsv(read_source("en_us-test.tsv", base_url))
    chinese, chinese_samples = read_tsv(read_source("cmn_hans_cn-test.tsv", base_url))
    archive = read_source("en_us-test.tar.gz", base_url)
    parallel_ids = english.keys() & chinese.keys()
    selected, missing_recordings, invalid_recordings, peak_disk_bytes = select_audio(
        archive, samples, parallel_ids
    )
    manifest = DATA / "manifest.jsonl"
    temporary = manifest.with_suffix(".jsonl.part")
    with temporary.open("w", encoding="utf-8") as output:
        for identifier, transcript in english.items():
            if identifier in selected:
                output.write(json.dumps({
                    "id": identifier,
                    "wav": selected[identifier][1].relative_to(ROOT).as_posix(),
                    "en": transcript,
                    "zh": chinese[identifier],
                }, ensure_ascii=False) + "\n")
    temporary.replace(manifest)
    metrics = {
        "source_revision": REVISION,
        "english_test_rows": len(samples),
        "chinese_test_rows": len(chinese_samples),
        "english_ids": len(english),
        "chinese_ids": len(chinese),
        "parallel_ids": len(parallel_ids),
        "manifest_rows": len(selected),
        "english_ids_without_chinese": sorted(english.keys() - chinese.keys()),
        "chinese_ids_without_english": sorted(chinese.keys() - english.keys()),
        "parallel_ids_without_audio": sorted(parallel_ids - selected.keys()),
        "english_filenames_missing_from_archive": missing_recordings,
        "invalid_wav_candidates": invalid_recordings,
        "manifest_audio_seconds": sum(recording[2] for recording in selected.values()) / 16000,
        "peak_data_bytes_during_audio_extraction": peak_disk_bytes,
    }
    print(json.dumps(metrics, indent=2))


if __name__ == "__main__":
    main()
