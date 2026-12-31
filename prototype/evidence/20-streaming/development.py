"""Re-score the earlier 32 development items, preserving existing first-screen judgments."""
import json,sys
from pathlib import Path
from collections import Counter
sys.path.insert(0,str(Path('../19-japanese-first').resolve()))
from followup_report import results,profiles
from followup_review import collect
from followup import score

def records(file):
    return list(map(json.loads, file.read_text().splitlines()))

prior={}
for version in ['pilot10','pilot12','pilot13','pilot14']:
    for r in records(results/f'review-next-{version}.jsonl'):
        k=r['id'],r['screen']
        assert k not in prior or r==prior[k]
        prior[k]=r
items,_=collect('next','sync20')
new=records(Path('results/development-review.jsonl'))
assert [(r['id'],r['screen']) for r in new]==[k for k in items if k not in prior]
for r in new:
    assert r['grade'] in ('A','B','C','D') and r['reason']
    prior[r['id'],r['screen']]=r
output={}
for version in ['pilot14','sync20']:
    data,_=score(version)
    _,pairs=collect('next',version)
    output[version]={}
    for p in profiles:
        a=pairs[p,version]
        grades=Counter(prior[k]['grade'] for k,t in a)
        timing=data[p]['pairs']['seven']['after']
        output[version][p]=dict(**grades,by500=sum(prior[k]['grade']=='A' and 0<=t<=500 for k,t in a),
            p50=timing['p50'],p95=timing['p95'])
print(output)
path=Path('results/development.json')
if '--write' in sys.argv:path.write_text(json.dumps(output,indent=2)+'\n')
assert output==json.loads(path.read_text())
