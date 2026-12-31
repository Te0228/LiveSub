"""Prepare a single, pinned Mac model profile for packagers and developers."""

import argparse
import importlib.util
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location(
    "english", ROOT / "scripts/download-english-model.py"
)
english = importlib.util.module_from_spec(spec)
spec.loader.exec_module(english)

PROFILES = {
    "0.8B": (
        "ggml-org/Qwen3.5-0.8B-GGUF",
        "807dfd9a6fadbf703207aac3bfb0b2b3040d077c",
        "Qwen3.5-0.8B-Q8_0.gguf",
        "37ae482d336108d23516fa35e8e0c4126688d81018b87178a18d752a1357814f",
    ),
    "2B": (
        "mradermacher/Qwen3.5-2B-GGUF",
        "064259e76b8b1f0ab1b0f5d948f58cf911507933",
        "Qwen3.5-2B.Q3_K_M.gguf",
        "c72e711de66aae090cd8e72a08c0e6cfb914e690961680120b0c5505d8f23e77",
    ),
}
LLAMA_REV = "f74e2fa6a31cc33ab4ee4ae516641cfe62df3924"
JAPANESE_REPO = "csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17"
JAPANESE_REVISION = "2365baeacb507f821a0c8120fcee3d484dba7a07"
JAPANESE_FILES = {
    "model.int8.onnx": "c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51",
    "tokens.txt": "f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc",
}


def server():
    override = os.environ.get("LIVESUB_MAC_SERVER")
    local = (
        Path(override).resolve() if override else ROOT / "resources/bin/llama-server"
    )
    if not override and not local.exists():
        # Build one statically linked executable. No Homebrew libraries in the DMG.
        source = ROOT / "dist/llama.cpp" / LLAMA_REV
        build = source / "build"
        if not (source / ".git").exists():
            subprocess.run(["git", "init", str(source)], check=True)
        if not (source / "CMakeLists.txt").exists():
            subprocess.run(
                [
                    "git",
                    "-C",
                    source,
                    "fetch",
                    "--depth=1",
                    "https://github.com/ggml-org/llama.cpp.git",
                    LLAMA_REV,
                ],
                check=True,
            )
            subprocess.run(
                ["git", "-C", source, "checkout", "--detach", LLAMA_REV], check=True
            )
        if (
            subprocess.check_output(
                ["git", "-C", source, "rev-parse", "HEAD"], text=True
            ).strip()
            != LLAMA_REV
        ):
            raise ValueError("Unexpected llama.cpp source revision")
        subprocess.run(
            [
                "cmake",
                "-S",
                source,
                "-B",
                build,
                "-DCMAKE_BUILD_TYPE=Release",
                "-DCMAKE_OSX_DEPLOYMENT_TARGET=15.0",
                "-DCMAKE_OSX_ARCHITECTURES=arm64",
                "-DGGML_NATIVE=OFF",
                "-DGGML_METAL=ON",
                "-DGGML_METAL_EMBED_LIBRARY=ON",
                "-DBUILD_SHARED_LIBS=OFF",
                "-DLLAMA_BUILD_SERVER=ON",
                "-DLLAMA_BUILD_TESTS=OFF",
                "-DLLAMA_OPENSSL=OFF",
                "-DGGML_OPENMP=OFF",
                "-DLLAMA_BUILD_UI=OFF",
            ],
            check=True,
        )
        subprocess.run(
            ["cmake", "--build", build, "--target", "llama-server", "-j", "4"],
            check=True,
        )
        subprocess.run(
            ["install", "-m", "755", build / "bin/llama-server", local], check=True
        )
    version = subprocess.check_output(
        [local, "--version"], stderr=subprocess.STDOUT, text=True
    )
    if LLAMA_REV[:7] not in version:
        raise ValueError(
            f"Expected llama.cpp {LLAMA_REV[:7]}. Move {local} aside to rebuild."
        )
    for executable in (local, ROOT / "resources/bin/mac-audio-capture"):
        subprocess.run(["lipo", executable, "-verify_arch", "arm64"], check=True)
        libs = subprocess.check_output(
            ["otool", "-L", executable], text=True
        ).splitlines()[1:]
        for dep in libs:
            if not dep.strip().startswith(
                ("/System/Library/", "/usr/lib/", "@rpath/libswift")
            ):
                raise ValueError(
                    f"{executable.name} depends on a non-system library: {dep}"
                )


def prepare_japanese_model(endpoint):
    model_dir = ROOT / "resources/models/sensevoice-ja"
    model_dir.mkdir(parents=True, exist_ok=True)
    base_url = f"{endpoint}/{JAPANESE_REPO}/resolve/{JAPANESE_REVISION}"
    for filename, expected in JAPANESE_FILES.items():
        target = model_dir / filename
        if target.is_file() and english.file_sha256(target) == expected:
            print(f"Reusing Japanese {filename} (SHA256 verified)", flush=True)
            continue
        print(f"Downloading Japanese {filename}", flush=True)
        english.download_checked(f"{base_url}/{filename}", target, expected)
    print(f"Japanese SenseVoice model verified in {model_dir}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("profile", choices=PROFILES, nargs="?", default="0.8B")
    profile = parser.parse_args().profile
    server()
    if english.main():
        return 1
    endpoint = (os.environ.get("HF_ENDPOINT") or "https://huggingface.co").rstrip("/")
    prepare_japanese_model(endpoint)
    repo, revision, filename, sha = PROFILES[profile]
    model = ROOT / "resources/models/qwen" / filename
    model.parent.mkdir(parents=True, exist_ok=True)
    if not model.is_file() or english.file_sha256(model) != sha:
        print(f"Downloading {filename}", flush=True)
        english.download_checked(
            f"{endpoint}/{repo}/resolve/{revision}/{filename}", model, sha
        )
    notices = ROOT / "dist/licenses"
    notices.mkdir(parents=True, exist_ok=True)
    third_party = notices / "onnxruntime-notices.txt"
    expected = "0e07b95f3a8d6230037707c5c4a2b554d12c4cb67369669ac255635528ffcee2"
    if not third_party.is_file() or english.file_sha256(third_party) != expected:
        english.download_checked(
            "https://raw.githubusercontent.com/microsoft/onnxruntime/v1.24.4/ThirdPartyNotices.txt",
            third_party,
            expected,
        )
    print(f"Verified {filename}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
