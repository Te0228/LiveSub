"""Corpus scores, matched-pair bootstrap and ASR diagnostics. Run in this directory."""

import collections
import hashlib
import json
import math
from pathlib import Path

import jiwer
import numpy as np
import sacrebleu
from sacrebleu.metrics import BLEU, CHRF
from whisper_normalizer.english import EnglishTextNormalizer

assert sacrebleu.__version__ == "2.5.1"
D = Path("data")


def lines(path, n):
    rows = Path(path).read_text().splitlines()
    assert len(rows) == n, (path, len(rows))
    return rows


def objects(path, n):
    return [json.loads(x) for x in lines(path, n)]


def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def quantiles(xs):
    a = sorted(xs)
    return (
        dict(
            n=len(a),
            p50=a[math.ceil(0.5 * len(a)) - 1],
            p95=a[math.ceil(0.95 * len(a)) - 1],
        )
        if a
        else dict(n=0)
    )


def evaluate(ref, systems, pairs):
    # Identical resampled row indices for all systems. Sentence bootstrap of corpus scores.
    n = len(ref)
    num = 2000
    rng = np.random.default_rng(42)
    weights = rng.multinomial(n, np.full(n, 1 / n), size=num).astype(float)
    metrics = {
        "chrF++": CHRF(word_order=2),
        "spBLEU": BLEU(tokenize="flores200"),
        "BLEU-zh": BLEU(tokenize="zh"),
    }
    rows = {k: dict(empty=sum(not y.strip() for y in v)) for k, v in systems.items()}
    result = dict(n=n, scores=rows, paired_95={}, signatures={})
    for metric, m in metrics.items():
        boots = {}
        for name, h in systems.items():
            assert len(h) == len(ref)
            sc = m.corpus_score(h, [ref])
            rows[name][metric] = round(sc.score, 4)
            if metric == "spBLEU":
                rows[name]["length_ratio"] = round(sc.sys_len / sc.ref_len, 4)
            result["signatures"][metric] = str(m.get_signature())
            stats = np.asarray(m._extract_corpus_statistics(h, [ref]), dtype=np.float64)
            calc = lambda line: m._compute_score_from_stats(line.tolist()).score
            assert abs(calc(stats.sum(axis=0)) - sc.score) < 1e-6
            boots[name] = np.array([calc(z) for z in (weights @ stats)])
        for a, b in pairs:
            delta = boots[a] - boots[b]
            ci = np.percentile(delta, [2.5, 97.5]).round(4).tolist()
            result["paired_95"].setdefault(a + " minus " + b, {})[metric] = dict(
                diff=round(rows[a][metric] - rows[b][metric], 4), CI=ci
            )
    print(json.dumps(result, ensure_ascii=False, indent=2), flush=True)
    return result


def asr(ref, trace, recognized):
    norm = EnglishTextNormalizer()
    src = [norm(x["en"]) for x in ref]
    hyp = [norm(x) for x in recognized]
    w = jiwer.process_words(src, hyp)
    n = sum(len(s.split()) for s in src)
    assert n == w.hits + w.substitutions + w.deletions
    assert abs((w.substitutions + w.deletions + w.insertions) / n - w.wer) < 1e-9
    partial = []
    first_final = []
    final_counts = []
    for r, t, h in zip(ref, trace, recognized):
        assert r["id"] == t["id"] and t["out"] == h
        p = [x["ms"] for x in t["events"] if x["kind"] == "partial"]
        f = [x["ms"] for x in t["events"] if x["kind"] == "final"]
        if p:
            partial.append(p[0])
        if f:
            first_final.append(f[0])
        final_counts.append(len(f))
    return dict(
        wer_pct=round(w.wer * 100, 4),
        S=w.substitutions,
        D=w.deletions,
        I=w.insertions,
        N=n,
        seconds=sum(t["samples"] for t in trace) / 16000,
        missing=sum(not x for x in recognized),
        final_count_histogram=dict(sorted(collections.Counter(final_counts).items())),
        first_partial_audio_ms=quantiles(partial),
        first_final_audio_ms=quantiles(first_final),
    )
