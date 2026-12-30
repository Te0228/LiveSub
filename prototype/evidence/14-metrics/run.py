"""Run two independent local replays then print the scorecard, keeping old runs."""

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
REPLAY = HERE.parent / "13-ready"
FIXTURES = HERE.parent / "11-optimize"
SCORE = HERE / "scorecard.mjs"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "tag", help="New name for the two runs. Creates <tag>-1 and <tag>-2."
    )
    args = parser.parse_args()
    if not re.fullmatch(r"[a-zA-Z0-9_-]+", args.tag):
        parser.error("Use letters, digits, underscores or dashes.")
    tags = [args.tag + "-1", args.tag + "-2"]
    for folder in ["logs", "results"]:
        for tag in tags:
            if any((HERE / "runs" / folder).glob(tag + "-*")):
                parser.error("Use a new tag to preserve the existing runs.")
    clocks = json.loads((FIXTURES / "results/fixtures.json").read_text())
    if json.loads((FIXTURES / "data/clock.json").read_text()) != clocks:
        parser.error("Fixture clock differs from the pinned audio.")
    for i, clock in enumerate(clocks, 1):
        path = FIXTURES / f"data/pair-{i}.wav"
        if hashlib.sha256(path.read_bytes()).hexdigest() != clock["sha256"]:
            parser.error(f"{path.name} differs from the pinned audio.")
    manifest = HERE.parent / "10-bench/fleurs/data/manifest.jsonl"
    baseline = json.loads((FIXTURES / "results/quality.json").read_text())
    if hashlib.sha256(manifest.read_bytes()).hexdigest() != baseline["manifest_sha256"]:
        parser.error("FLEURS manifest differs from the pinned corpus.")
    env = dict(os.environ, LIVESUB_TRACE="1", MODELS="0.8B,2B")
    for key in ["BASE", "EXTRA", "DEMO", "SKIP_PAIRS", "ELECTRON_RUN_AS_NODE"]:
        env.pop(key, None)
    subprocess.run(["npm", "run", "build"], cwd=ROOT, env=env, check=True)
    for tag in tags:
        subprocess.run(
            [sys.executable, "-u", "measure.py", tag, "3"],
            cwd=REPLAY,
            env=env,
            check=True,
        )
    subprocess.run(["node", str(SCORE), *tags], cwd=ROOT, env=env, check=True)


if __name__ == "__main__":
    main()
