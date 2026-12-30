"""Score fixed-order FLEURS hypotheses only. No model calls or downloads."""

import hashlib
import json
import sys
from importlib.metadata import version
from pathlib import Path

import jiwer
from sacrebleu.metrics import BLEU, CHRF
from whisper_normalizer.english import EnglishTextNormalizer

HERE = Path(__file__).resolve().parent
HISTORY = HERE.parent / "11-optimize"
VERSIONS = {"sacrebleu": "2.5.1", "jiwer": "4.0.0", "whisper-normalizer": "0.1.12"}


def evaluate(rows):
    if not rows or len({r["id"] for r in rows}) != len(rows):
        raise ValueError("Empty corpus or duplicate recording")
    for name, expected in VERSIONS.items():
        if version(name) != expected:
            raise ValueError(f"Expected {name}=={expected}")
    norm = EnglishTextNormalizer()
    en = [norm(r["en"]) for r in rows]
    asr = [norm(r["asr"]) for r in rows]
    zh = [r["zh"] for r in rows]
    mt = [r["mt"] for r in rows]
    words = jiwer.process_words(en, asr)
    n = words.hits + words.deletions + words.substitutions
    result = {
        "n": len(rows),
        "werPct": round(100 * words.wer, 4),
        "errors": {
            "S": words.substitutions,
            "D": words.deletions,
            "I": words.insertions,
            "N": n,
        },
        "emptyASR": sum(not s.strip() for s in asr),
        "emptyMT": sum(not s.strip() for s in mt),
        "versions": VERSIONS,
        "signatures": {},
    }
    for key, metric in [
        ("chrF++", CHRF(word_order=2)),
        ("BLEU-zh", BLEU(tokenize="zh")),
    ]:
        result[key] = round(metric.corpus_score(mt, [zh]).score, 4)
        result["signatures"][key] = str(metric.get_signature())
    return result


def verify_history():
    # Recompute from the original saved hypotheses. Do not regenerate model output.
    baseline = json.loads((HISTORY / "results/quality.json").read_text())
    manifest = HERE.parent / "10-bench/fleurs/data/manifest.jsonl"
    if hashlib.sha256(manifest.read_bytes()).hexdigest() != baseline["manifest_sha256"]:
        raise ValueError("Unexpected FLEURS manifest")
    refs = list(map(json.loads, manifest.read_text().splitlines()))
    data = HISTORY / "data"
    asr = list(map(json.loads, (data / "app.jsonl").read_text().splitlines()))
    if [x["id"] for x in asr] != [x["id"] for x in refs]:
        raise ValueError("ASR order differs from FLEURS")
    out = {}
    for model in ["0.8B", "2B"]:
        key = model + " app"
        path = data / f"app-final-{model}.hyp"
        if (
            hashlib.sha256(path.read_bytes()).hexdigest()
            != baseline["detail"][key]["hypothesis_sha256"]
        ):
            raise ValueError("Unexpected hypothesis file")
        out[model] = s = evaluate(
            [
                dict(**ref, asr=r["out"], mt=h)
                for ref, r, h in zip(
                    refs, asr, path.read_text().splitlines(), strict=True
                )
            ]
        )
        if s["n"] != baseline["n"] or s["werPct"] != baseline["asr"]["app"]["wer_pct"]:
            raise ValueError("Historical WER mismatch")
        for k in s["signatures"]:
            if (
                s[k] != baseline["scores"][key][k]
                or s["signatures"][k] != baseline["signatures"][k]
            ):
                raise ValueError(f"Different historical {k}")
    return out


if __name__ == "__main__":
    scores = (
        verify_history()
        if sys.argv[1:] == ["--verify-history"]
        else evaluate(json.load(sys.stdin))
    )
    print(json.dumps(scores, indent=2))
