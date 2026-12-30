"""Score paired wall-clock replays. No missing result is silently dropped."""

import csv
import hashlib
import json
import math
import re
import sys
from pathlib import Path

dest = Path("results")
prior = Path("../11-optimize/results/quality.json")
onsets = json.loads(Path("data/onsets.json").read_text())
models = ["0.8B", "2B"]
stages = {
    "previous": ("base", "extraBase"),
    "current": (sys.argv[1] if len(sys.argv) > 1 else "retry", "extraFocus"),
}


def rows(path):
    return [json.loads(s) for s in path.read_text().splitlines()]


def load(tag, model):
    rr = rows(dest / f"{tag}-{model}.jsonl")
    assert len({r["id"] for r in rr}) == len(rr)
    return rr


def stats(values):
    return {
        f"p{p}": round(sorted(values)[math.ceil(len(values) * p / 100) - 1], 2)
        for p in (50, 95)
    }


def displayed(event):
    return event.get("shown", event["translated"]) if event.get("draw") else ""


def first(r):
    return next(
        (e for e in r["events"] if re.search("[一-鿿].*[一-鿿]", displayed(e))), None
    )


finals = {r["id"]: " ".join(r["finals"]) for r in rows(Path("data/matched.jsonl"))}


def entry(model, name, r):
    e = first(r)
    if e is None:
        raise ValueError(f"Missing first Chinese, {model}, {name}, {r['id']}")
    onset = onsets[str(r["id"])]
    return dict(
        group=name,
        model=model,
        id=r["id"],
        onset=onset,
        draw=e["draw"],
        elapsed=round(e["draw"] - onset, 2),
        first_request=r["requests"][0][0],
        first_request_prefix=int(
            (finals[r["id"]] + " ").startswith(r["requests"][0][1] + " ")
        ),
        late_frames=r["framesLate"],
        worst_frame_ms=round(r["worst"], 2),
        chinese_characters=len(re.findall("[一-鿿]", displayed(e))),
    )


def pairs(rr):
    assert [r["id"] for r in rr] == ["pair-1", "pair-2", "pair-3"]
    checked = []
    for r, fact, final, second in zip(
        rr,
        ["暖|温度.*升", "(没|未|不).*批准", "销.*(增|升)"],
        ["年", "(没|未|不).*批准.*预算", "百分之十五|15[%％]"],
        ["鲸.*北", "周五|星期五", "缓"],
        strict=True,
    ):
        drawn = [e for e in r["events"] if e.get("draw")]
        finals = [e for e in drawn if e["isFinal"]]
        fact_at = next(
            (e["draw"] for e in drawn if re.search(fact, displayed(e))), None
        )
        valid = (
            len(finals) == 2
            and bool(re.search(final, displayed(finals[0])))
            and bool(re.search(second, displayed(finals[1])))
            and not any(
                re.search("百分之五|(?<![0-9])(5|50)[%％]", displayed(e)) for e in drawn
            )
        )
        checked.append(
            dict(
                id=r["id"],
                first=first(r)["draw"] if first(r) else None,
                predicate=fact_at,
                second_start=r["second"],
                before_next=fact_at is not None and fact_at < r["second"],
                both_finals_pass=valid,
                tail=round(finals[-1]["draw"] - r["end"], 2)
                if len(finals) == 2
                else None,
                frames_late=r["framesLate"],
                cues=[
                    dict(ms=e["draw"], text=displayed(e), final=e["isFinal"])
                    for e in drawn
                ],
            )
        )
    return checked


def compare(old, new):
    assert [r["id"] for r in old] == [r["id"] for r in new]
    left, right = [stats([r["elapsed"] for r in group]) for group in (old, new)]
    return dict(
        n=len(old),
        previous=left,
        current=right,
        reduction_pct={k: round(100 * (1 - right[k] / left[k]), 2) for k in left},
        faster=sum(y["elapsed"] < x["elapsed"] for x, y in zip(old, new, strict=True)),
        slowest_current=max(new, key=lambda v: v["elapsed"])["id"],
    )


def quality_check():
    parts = [r["finals"] for r in rows(Path("data/matched.jsonl"))]
    sig = hashlib.sha256(json.dumps(parts, ensure_ascii=False).encode()).hexdigest()
    assert (
        len(parts) == 349
        and sig == json.loads(prior.read_text())["asr"]["app"]["segment_sha256"]
    )
    return dict(
        recordings=len(parts), segments=sum(map(len, parts)), segment_sha256=sig
    )


data = []
summary = {
    "units": "ms",
    "estimator": "nearest rank",
    "final_inputs_from_saved_asr": quality_check(),
}
cases = {}
for m in models:
    cases[m] = {}
    by_stage = {}
    for stage, (tag, other) in stages.items():
        head, extra = load(tag, m), load(other, m)
        assert len(head) == 27 and len(extra) == 48
        assert len({r["id"] for r in head[:24] + extra}) == 72
        cases[m][stage] = pairs(head[24:])
        by_stage[stage] = [entry(m, stage, r) for r in head[:24] + extra]
        data.extend(by_stage[stage])
    before, after = by_stage.values()
    summary[m] = {
        "initial": compare(before[:24], after[:24]),
        "additional": compare(before[24:], after[24:]),
        "combined": compare(before, after),
        "prefix_mismatch_ids": {
            name: [r["id"] for r in rr if not r["first_request_prefix"]]
            for name, rr in by_stage.items()
        },
    }
    # Report an additional pass separately, always retaining the earlier pass.
    for tag, label in [("alone", "repeat"), ("confirm", "confirm")]:
        if not (dest / f"{tag}-{m}.jsonl").exists():
            continue
        rerun = load(tag, m)
        assert len(rerun) == 27
        repeat = [entry(m, label, r) for r in rerun[:24]]
        data.extend(repeat)
        cases[m][label] = pairs(rerun[24:])
        summary[m][label + "_initial"] = compare(before[:24], repeat)
        summary[m][label + "_combined"] = compare(before, repeat + after[24:])
        summary[m][label + "_max_frame_lag_including_pairs"] = round(
            max(r["worst"] for r in rerun), 2
        )
    if (dest / f"checkLoad-{m}.jsonl").exists():
        cases[m]["lower_load_pairs"] = pairs(load("checkLoad", m))
stress = dest / "focus-0.8B.jsonl"
if stress.exists():
    loaded = load("focus", "0.8B")
    cases["0.8B"]["contended"] = pairs(loaded[24:])
    dropped = [entry("0.8B", "contended", r) for r in loaded[:24]]
    data.extend(dropped)
    summary["contended"] = {
        "n": 24,
        "first_display": stats([d["elapsed"] for d in dropped]),
        "max_frame_lag_including_pairs": round(max(r["worst"] for r in loaded), 2),
    }
with (dest / "latency.csv").open("w", newline="") as f:
    writer = csv.DictWriter(f, fieldnames=list(data[0]), lineterminator="\n")
    writer.writeheader()
    writer.writerows(data)
for name, values in [("summary", summary), ("pairs", cases)]:
    (dest / f"{name}.json").write_text(
        json.dumps(values, ensure_ascii=False, indent=2) + "\n"
    )
print(json.dumps(summary, ensure_ascii=False, indent=2))
