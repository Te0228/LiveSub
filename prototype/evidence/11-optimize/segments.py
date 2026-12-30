"""Score actual endpoint segments, never passing references to the model."""

import hashlib
import json
import re
from collections import Counter
from pathlib import Path

from score import asr, digest, evaluate, objects
from translate import run

D = Path("data")
O = Path("results")
manifest_path = Path("../10-bench/fleurs/data/manifest.jsonl")
manifest = objects(manifest_path, 349)
loop = re.compile(r"(.{2,16})\1{3,}")
parts = {}
recognition = {}
for tag in ("agc", "app"):
    rows = objects(D / f"{tag}.jsonl", 349)
    assert [r["id"] for r in rows] == [r["id"] for r in manifest]
    parts[tag] = [[e["txt"] for e in r["events"] if e["kind"] == "final"] for r in rows]
    text = [" ".join(rec) for rec in parts[tag]]
    assert text == [r["out"] for r in rows]
    recognition[tag] = asr(manifest, rows, text)
    recognition[tag]["segment_sha256"] = hashlib.sha256(
        json.dumps(parts[tag], ensure_ascii=False).encode()
    ).hexdigest()
    recognition[tag]["wer_after_first_50"] = asr(manifest[50:], rows[50:], text[50:])[
        "wer_pct"
    ]

unique = list(
    dict.fromkeys(s for subset in parts.values() for rec in subset for s in rec)
)
systems, details, pairs = {}, {}, []
for model in ("0.8B", "2B"):
    results = dict(zip(unique, run(model, "segments", unique), strict=True))
    retry = [s for s in unique if loop.search(results[s]["translation"])]
    retried = run(model, "retry", retry, penalty=1.18)
    results.update(zip(retry, retried, strict=True))

    def clean(s):
        r = results[s]
        t = r["translation"]
        return (
            " ".join(t.splitlines())
            if r["status"] == "stop" and not loop.search(t)
            else ""
        )

    for tag, recordings in parts.items():
        key = f"{model} {tag}"
        hyp = ["".join(clean(s) for s in rec) for rec in recordings]
        systems[key] = hyp
        dest = D / f"{tag}-final-{model}.hyp"
        dest.write_text("".join(s + "\n" for s in hyp))
        segments = [s for rec in recordings for s in rec]
        details[key] = dict(
            segments=len(segments),
            retries=sum(s in retry for s in segments),
            finish=dict(Counter(results[s]["status"] for s in segments)),
            missing_segments=sum(not clean(s) for s in segments),
            missing_recordings=sum(not h for h in hyp),
            hypothesis_sha256=digest(dest),
        )
    pairs.append((model + " app", model + " agc"))

ref = [r["zh"] for r in manifest]
scores = evaluate(ref, systems, pairs)
scores["detail"] = details
scores["asr"] = recognition
scores["manifest_sha256"] = digest(manifest_path)
scores["after_first_50"] = evaluate(
    ref[50:], {k: v[50:] for k, v in systems.items()}, pairs
)
(O / "quality.json").write_text(json.dumps(scores, indent=2) + "\n")
