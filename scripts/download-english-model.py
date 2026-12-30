#!/usr/bin/env python3
"""Download the pinned English streaming ASR model for LiveSub."""

import hashlib
import os
import shutil
import sys
import tempfile
from http.client import HTTPException
from pathlib import Path
from urllib.request import urlopen


REPO = "csukuangfj/sherpa-onnx-streaming-zipformer-en-2023-06-21"
REVISION = "9a65b6ea94c311ca770c2bf895b30f456a22d703"
MODEL_DIR = Path(__file__).resolve().parents[1] / "resources/models/sherpa-streaming-en"
FILES = {
    "encoder-epoch-99-avg-1.int8.onnx": "32c98281c7bd8b63e3e142d007251b37f120572e8fdea9a4f5a79ce22b10ec4f",
    "decoder-epoch-99-avg-1.onnx": "9da02b77cb08826756ec6a88635f35a40374e4164e7c6359121a9145958a6ceb",
    "joiner-epoch-99-avg-1.int8.onnx": "831477d390e59a61f1b6a6f763b9903e6c6366ff6034f1ddba613be82637122f",
    "tokens.txt": "49e3c2646595fd907228b3c6787069658f67b17377c60aeb8619c4551b2316fb",
}


def file_sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def download_checked(url, destination, expected_sha256):
    temporary_path = None
    try:
        with tempfile.NamedTemporaryFile(
            dir=destination.parent, prefix=f".{destination.name}.", suffix=".part", delete=False
        ) as stream:
            temporary_path = Path(stream.name)
            with urlopen(url, timeout=60) as response:
                shutil.copyfileobj(response, stream)

        actual_sha256 = file_sha256(temporary_path)
        if actual_sha256 != expected_sha256:
            raise ValueError(f"SHA256 mismatch: expected {expected_sha256}, got {actual_sha256}")

        temporary_path.chmod(0o644)
        temporary_path.replace(destination)
    finally:
        if temporary_path is not None:
            temporary_path.unlink(missing_ok=True)


def main():
    endpoint = (os.environ.get("HF_ENDPOINT") or "https://huggingface.co").rstrip("/")
    base_url = f"{endpoint}/{REPO}/resolve/{REVISION}"
    try:
        MODEL_DIR.mkdir(parents=True, exist_ok=True)
    except OSError as error:
        print(f"Unable to create {MODEL_DIR}: {error}", file=sys.stderr)
        return 1

    for source_name, expected_sha256 in FILES.items():
        destination = MODEL_DIR / source_name.replace(".int8.onnx", ".onnx")
        try:
            if destination.is_file() and file_sha256(destination) == expected_sha256:
                print(f"Reusing {destination.name} (SHA256 verified)", flush=True)
                continue

            print(f"Downloading {source_name}", flush=True)
            download_checked(f"{base_url}/{source_name}", destination, expected_sha256)
        except (HTTPException, OSError, ValueError) as error:
            print(f"Unable to prepare {destination.name}: {error}", file=sys.stderr)
            return 1

    print(f"English streaming model ready in {MODEL_DIR}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
