"""Nearest-rank latency from first speech to caption events, in milliseconds."""

import json
import math
import re
import sys
from pathlib import Path

R = Path(__file__).resolve().parent / "results"
tag = sys.argv[1] if len(sys.argv) > 1 else "verified"
baseline = json.loads((R / "baseline.json").read_text())
results = {}


def stats(xs):
    return {
        f"p{p}": round(sorted(xs)[math.ceil(len(xs) * p / 100) - 1], 2)
        for p in (50, 95)
    }


for m, old in baseline.items():
    rows = [json.loads(s) for s in (R / f"{tag}-{m}.jsonl").read_text().splitlines()]
    assert len(rows) == len(old) == 9
    first, tail, lead = [], [], []
    matched = all(
        r["second"] == b["second"] and r["end"] == b["end"] for r, b in zip(rows, old)
    )
    for r, b in zip(rows, old):
        assert all(r[k] == b[k] for k in ("id", "rep"))
        events = r["events"]
        finals = [e for e in events if e["isFinal"]]
        assert len(finals) == 2 and len({e["segment"] for e in finals}) == 2, r
        prefix, (a, z) = events[0]["translated"], [e["translated"] for e in finals]
        if r["id"] == 1:
            assert "暖" in prefix and "年" in a and "鲸" in z and "北" in z, r
        if r["id"] == 2:
            assert (
                re.search("(没|未|不).*批准", prefix)
                and "预算" in a
                and re.search("星期五|周五", z)
            ), r
        if r["id"] == 3:
            assert (
                re.search("销.*(增|升)", prefix)
                and re.search("百分之十五|15[%％]", a)
                and "缓" in z
            ), r
            assert not any(
                re.search("百分之五|(?<![0-9])(5|50)[%％]", e["translated"])
                for e in events
            ), r
        first.append(events[0]["ms"])
        lead.append(r["second"] - first[-1])
        tail.append(finals[-1]["ms"] - r["end"])
    result = dict(
        n=len(rows),
        final_only_first=stats([b["first"] for b in old]),
        previous_preview=stats([b["preview"] for b in old]),
        first=stats(first),
        previous_tail=stats([b["last"] - b["end"] for b in old]),
        tail=stats(tail),
        before_second=dict(
            final_only=sum(b["first"] < b["second"] for b in old),
            previous_preview=sum(b["preview"] < b["second"] for b in old),
            current=sum(x > 0 for x in lead),
        ),
        min_lead=round(min(lead), 2),
    )
    for before, after in [
        ("final_only_first", "first"),
        ("previous_preview", "first"),
        ("previous_tail", "tail"),
    ]:
        result[before + "_reduction_pct"] = {
            p: round(100 * (1 - result[after][p] / result[before][p]), 2)
            for p in ("p50", "p95")
        }
    if not matched:
        result = dict(
            n=len(rows),
            first=stats(first),
            tail=stats(tail),
            min_lead=round(min(lead), 2),
            current_before_second=sum(x > 0 for x in lead),
            warning="Different synthesized timings. No historical comparison.",
        )
    results[m] = result
print(json.dumps(results, indent=2))
(R / f"{tag}-latency.json").write_text(json.dumps(results, indent=2) + "\n")
