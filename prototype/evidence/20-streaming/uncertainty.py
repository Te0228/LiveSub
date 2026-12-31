"""Resample whole paired recording IDs with both model profiles as a block."""
import json,sys
from pathlib import Path
import numpy as np

rows=json.loads(Path('results/display.json').read_text())['cases']
ids=sorted(set(r['id'] for r in rows))
assert len(ids)==38 and all(sorted(r['profile'] for r in rows if r['id']==i)==['0.8B','2B'] for i in ids)
rng=np.random.default_rng(42)
draws=rng.integers(38,size=(10000,38))
report={}
for mode in ['index','restart','reset','textOnly','la2','mask1','mask2','mask10']:
    report[mode]={}
    for j,key in enumerate(['first','absent','complete','repeat']):
        if not j:continue
        values=np.array([sum(r['counts']['visible'][j]-r['counts'][mode][j] for r in rows if r['id']==i) for i in ids])
        interval=np.percentile(values[draws].mean(axis=1),[2.5,97.5])
        report[mode][key]=dict(delta=round(values.mean(),4),interval=np.round(interval,4).tolist(),
            fewer=int(sum(values<0)),same=int(sum(values==0)),more=int(sum(values>0)))
    print(mode,report[mode])
path=Path('results/uncertainty.json')
if '--write' in sys.argv:path.write_text(json.dumps(report,indent=2)+'\n')
assert json.loads(path.read_text())==report
