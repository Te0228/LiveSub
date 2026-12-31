"""Check saved reports against recorded outputs, without running either model."""
import json
import subprocess
import sys
from pathlib import Path

root = Path(__file__).resolve().parent
results = root / "results"
scorer = [sys.executable, "-B", "score.py"]


def check(name, command):
    report = json.loads(subprocess.check_output(command, cwd=root))
    expected = json.loads((results / name).read_text())
    if report != expected:
        raise ValueError(f"{name} differs from the recorded events")
    print(f"OK {name}")
    return report


check("whole.json", [*scorer, "--whole", results / "whole.jsonl"])
ids = [json.loads(line)["id"] for line in (results / "references.jsonl").read_text().splitlines()]
profiles = ["0.8B", "2B"]
for label, name in (("run01", "first"), ("run02", "second"), ("run03", "replay"), ("screen01", "screen")):
    logs = [results / f"{label}-{profile}.jsonl" for profile in profiles]
    reports = check(f"{name}.json", [*scorer, *logs])
    expected_ids = ids[40::70] if label == "screen01" else ids[25:33]
    if [r["profile"] for r in reports] != profiles:
        raise ValueError(f"{label}: wrong model profiles")
    for report in reports:
        if [r["id"] for r in report["details"]] != expected_ids:
            raise ValueError(f"{label}: missing or reordered audio")
    if label == "screen01":
        check("reading.json", ["node", "reading.mjs", *logs])
