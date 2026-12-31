#!/usr/bin/env python3
"""Prepare paired Japanese speech and Chinese references from FLEURS test."""

import argparse
import hashlib
import json
import re
import struct
import subprocess
import tarfile
from pathlib import Path


EVIDENCE = Path(__file__).resolve().parents[2]
WORK = EVIDENCE / "16-japanese/work/corpus"
CHINESE_CACHE = EVIDENCE / "10-bench/fleurs/data/cmn_hans_cn-test.tsv"
REVISION = "70bb2e84b976b7e960aa89f1c648e09c59f894dd"
SOURCES = {
    "ja_jp-test.tsv": (
        "data/ja_jp/test.tsv", 361174,
        "5dd9643511437414681ad3f23508596c621cdf78978724a09f1f06fefe9d300b",
    ),
    "ja_jp-test.tar.gz": (
        "data/ja_jp/audio/test.tar.gz", 448762391,
        "5de465fa7aaafc4e2c13aba44771550b8cd2dd29bb9b265daeb6d92ca8e0c136",
    ),
    "cmn_hans_cn-test.tsv": (
        "data/cmn_hans_cn/test.tsv", 491487,
        "5734461648f816181d7dab5fc79204b18c4b9bc2cd5138225b25c72d18385d21",
    ),
}


def source(name, base_url, cached=None):
    remote, size, digest = SOURCES[name]
    path = cached if cached is not None and cached.is_file() else WORK / name
    temporary = path.with_suffix(path.suffix + ".part")
    if not path.exists() and base_url:
        subprocess.run([
            "curl", "-fLsS", "--retry", "2", "--connect-timeout", "15", "--max-time", "600",
            "--max-filesize", str(size), "-o", str(temporary),
            f"{base_url}/datasets/google/fleurs/resolve/{REVISION}/{remote}",
        ], check=True)
    downloaded = not path.exists() and base_url is not None
    source_path = temporary if downloaded else path
    with source_path.open("rb") as handle:
        if source_path.stat().st_size != size or hashlib.file_digest(handle, "sha256").hexdigest() != digest:
            raise ValueError(f"Source size or SHA-256 mismatch: {source_path}")
    if downloaded:
        temporary.replace(path)
    return path


def test_tsv(path):
    references = {}
    first_recording = {}
    row_count = 0
    with path.open(encoding="utf-8") as handle:
        for line in handle:
            identifier, filename, raw_text, _, _, frames, _ = line.rstrip("\r\n").split("\t")
            identifier = int(identifier)
            if not raw_text or references.setdefault(identifier, raw_text) != raw_text:
                raise ValueError(f"Missing or conflicting reference for {identifier} in {path}")
            if re.fullmatch(r"[0-9]+\.wav", filename) is None:
                raise ValueError(f"Unexpected WAV filename in {path}: {filename}")
            first_recording.setdefault(identifier, (filename, int(frames)))
            row_count += 1
    return references, first_recording, row_count


def verify_wav(wav, frames):
    if wav[:4] != b"RIFF" or wav[8:12] != b"WAVE" or struct.unpack_from("<I", wav, 4)[0] + 8 != len(wav):
        raise ValueError("Malformed RIFF/WAVE header")
    audio_format = None
    data_size = None
    offset = 12
    while offset + 8 <= len(wav):
        chunk, size = struct.unpack_from("<4sI", wav, offset)
        payload = offset + 8
        offset = payload + size + size % 2
        if offset > len(wav):
            raise ValueError("Truncated RIFF chunk")
        if chunk == b"fmt " and size >= 16:
            audio_format = struct.unpack_from("<HHIIHH", wav, payload)
        if chunk == b"data":
            data_size = size
    if offset != len(wav) or audio_format != (3, 1, 16000, 64000, 4, 32) or frames <= 0 or data_size != frames * 4:
        raise ValueError("WAV format or sample count disagrees with FLEURS TSV")


def extract(archive_path, selected):
    (WORK / "audio").mkdir(exist_ok=True)
    members = {f"test/{filename}": (filename, frames) for filename, frames in selected.values()}
    if len(members) != len(selected):
        raise ValueError("Different selected IDs share a WAV filename")
    extracted = set()
    with tarfile.open(archive_path, "r|gz") as archive:
        for member in archive:
            if not member.isfile() or member.name not in members:
                continue
            if member.name in extracted:
                raise ValueError(f"Duplicate audio file in archive: {member.name}")
            filename, frames = members[member.name]
            with archive.extractfile(member) as recording:
                wav = recording.read()
            try:
                verify_wav(wav, frames)
            except ValueError as error:
                raise ValueError(f"{member.name}: {error}") from error
            destination = WORK / "audio" / filename
            temporary = destination.with_suffix(".wav.part")
            temporary.write_bytes(wav)
            temporary.replace(destination)
            extracted.add(member.name)
    missing = members.keys() - extracted
    if missing:
        raise ValueError(f"Missing WAV members from archive: {sorted(missing)}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", help="download absent source files via this Hugging Face base URL")
    args = parser.parse_args()
    base_url = args.base_url.rstrip("/") if args.base_url else None
    WORK.mkdir(parents=True, exist_ok=True)
    japanese_path = source("ja_jp-test.tsv", base_url)
    chinese_path = source("cmn_hans_cn-test.tsv", base_url, CHINESE_CACHE)
    archive_path = source("ja_jp-test.tar.gz", base_url)
    japanese, first_recording, japanese_count = test_tsv(japanese_path)
    chinese, _, chinese_count = test_tsv(chinese_path)
    selected = {identifier: record for identifier, record in first_recording.items() if identifier in chinese}
    extract(archive_path, selected)

    manifest = WORK / "manifest.jsonl"
    temporary = manifest.with_suffix(".jsonl.part")
    with temporary.open("w", encoding="utf-8") as output:
        for identifier, (filename, _) in selected.items():
            json.dump({
                "id": identifier, "audio": f"audio/{filename}",
                "ja": japanese[identifier], "zh": chinese[identifier],
            }, output, ensure_ascii=False)
            output.write("\n")
    temporary.replace(manifest)
    print(json.dumps({
        "revision": REVISION,
        "japanese_test_rows": japanese_count,
        "chinese_test_rows": chinese_count,
        "japanese_test_ids": len(japanese),
        "chinese_test_ids": len(chinese),
        "paired_ids": len(selected),
        "japanese_ids_without_chinese": sorted(japanese.keys() - chinese.keys()),
        "first_ten_ids": list(selected)[:10],
        "audio_seconds": sum(frames for _, frames in selected.values()) / 16000,
        "manifest_sha256": hashlib.sha256(manifest.read_bytes()).hexdigest(),
    }, indent=2))


if __name__ == "__main__":
    main()
