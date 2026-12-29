"""When is the first translation request eligible on human speech? Audio offsets only."""

import json
import sys
from pathlib import Path

from score import objects, quantiles

data = Path(sys.argv[1] if len(sys.argv) > 1 else "data")
control, app = (objects(data / (tag + ".jsonl"), 349) for tag in ("agc", "app"))


def first_final(row):
    return next(e["ms"] for e in row["events"] if e["kind"] == "final")


assert [r["id"] for r in control] == [r["id"] for r in app]
old = [first_final(r) for r in control]
new = [r["firstRequest"]["ms"] for r in app]
summary = dict(
    n=len(new),
    baseline_final_audio_ms=quantiles(old),
    first_request_audio_ms=quantiles(new),
    prior_to_app_final=sum(t < first_final(r) for t, r in zip(new, app)),
    prior_to_baseline=sum(a < b for a, b in zip(new, old)),
    character_prefix=sum(r["out"].startswith(r["firstRequest"]["text"]) for r in app),
    word_prefix=sum(
        (r["out"] + " ").startswith(r["firstRequest"]["text"] + " ") for r in app
    ),
)
print(summary)
Path("results/requests.json").write_text(json.dumps(summary, indent=2) + "\n")
