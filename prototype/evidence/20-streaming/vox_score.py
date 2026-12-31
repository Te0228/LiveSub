"""The first four complete streams only, selected by fixed order for a throughput screen."""
from pathlib import Path
import json, sys, unicodedata
import jiwer
def norm(s):
    return ''.join(c for c in unicodedata.normalize('NFKC',s).lower() if c.isalnum())
old = Path('../19-japanese-first/results')
wav = json.loads((old/'next-wav.json').read_text())[:4]
sense = list(map(json.loads, (old/'input-study13.jsonl').read_text().splitlines()))[:4]
report = {}
for delay in [240,480]:
    path = Path(f'results/vox-{delay}.jsonl')
    if not path.exists(): continue
    native = list(map(json.loads,path.read_text().splitlines()))
    assert len(native)==4 and [r['id'] for r in native]==[r['id'] for r in wav]==[r['id'] for r in sense]
    hyp = [norm(''.join(t for _,t in r['chunks'])) for r in native]
    reference = [norm(r['provided']) for r in sense]
    cost = sum(r['costMs'] for r in native)
    duration = sum(r['durationMs'] for r in wav)
    report[str(delay)] = dict(ms=round(cost,2), durationMs=duration, rtf=round(cost/duration,3),
        cer=round(jiwer.cer(reference,hyp),5), offlineSenseCer=round(jiwer.cer(reference,[norm(r['recognized']) for r in sense]),5))
print(report)
out=Path('results/vox.json')
if '--write' in sys.argv:out.write_text(json.dumps(report,indent=2)+'\n')
assert json.loads(out.read_text())==report
