"""Fifth-group pairing and version-masked semantic audit. Do not infer correctness from speed."""
from pathlib import Path
from collections import Counter
import hashlib, json, sys
import numpy as np

sys.path.insert(0, str(Path('../19-japanese-first').resolve()))
from measure import first, profiles, comparison

root = Path('results')
manifest = json.loads((root/'blind-wav.json').read_text())
starts = json.loads((root/'blind-onset.json').read_text())
assert len(manifest) == len(set(r['id'] for r in manifest)) == 32
assert [r['id'] for r in manifest] == [r['id'] for r in starts]
assert all(s['vad'] == s['estimates'][1] and s['vad'] is not None for s in starts)
refs = {r['id']:r for r in map(json.loads, Path('../16-japanese/results/references.jsonl').read_text().splitlines())}
pairs, items = {}, {}
for p in profiles:
    for version in ['seven','current']:
        records = list(map(json.loads,(root/f'blind-{version}-{p}.jsonl').read_text().splitlines()))
        samples = []
        for row, wav, start in zip(records, manifest, starts, strict=True):
            assert row['id'] == wav['id'] and row['profile'] == p and row['durationMs'] == wav['durationMs']
            frame = first(row)
            if frame:
                key = (row['id'],frame['text'])
                items[key] = {k:refs[row['id']][k] for k in ['id','ja','zh']} | dict(screen=key[1])
                ms = round(frame['t'] - start['vad'])
            else:
                key, ms = None, None
            samples.append((key, ms, row['framesLate'], row['maxLateMs']))
        pairs[p,version] = samples
order = sorted(items, key=lambda k:hashlib.sha256(f'livesub-masked:{k[0]}:{k[1]}'.encode()).digest())
labels = root/'blind-review.jsonl'
if '--mask' in sys.argv:
    for i,k in enumerate(order,1):
        r=items[k]
        print(i,r['screen'],'|',r['ja'],'|',r['zh'])
    sys.exit()
if '--label' in sys.argv:
    notes=Path('work/review.txt').read_text().splitlines()
    with labels.open('x') as f:
        for i,(k,note) in enumerate(zip(order,notes,strict=True),1):
            idx,grade,reason=note.split(' ',2)
            assert int(idx)==i and grade in ('A','B','C','D') and reason
            print(json.dumps(items[k]|dict(grade=grade,reason=reason),ensure_ascii=False),file=f)
rating = {None:'X'}
for key,annotation in zip(order, map(json.loads,labels.read_text().splitlines()), strict=True):
    assert items[key]=={k:v for k,v in annotation.items() if k not in ('grade','reason')}
    assert annotation['grade'] in ('A','B','C','D') and annotation['reason']
    rating[key] = annotation['grade']
results={}
for p in profiles:
    before,after = [[x[1] for x in pairs[p,v]] for v in ['seven','current']]
    c = comparison(before,after)
    # Retain missing translations as X. Historical point estimates use
    # observed draws. Also report the fixed-denominator fail-last ranks.
    for label,x in [('before',before),('after',after)]:
        fixed=sorted(float('inf') if t is None else t for t in x)
        c[label]['failLast']=[t if np.isfinite(t) else None for t in (fixed[15],fixed[30])]
    indices = np.random.default_rng(42).integers(32,size=(10000,32))
    def p50(x):
        draws = np.array(x, dtype=float)[indices]
        ranks = (np.isfinite(draws).sum(axis=1)-1)//2
        return np.sort(draws,axis=1)[np.arange(len(draws)),ranks]
    boot=100*(1-p50(after)/p50(before))
    c['reduction']=round(100*(1-c['after']['p50']/c['before']['p50']),2)
    c['interval']=np.round(np.percentile(boot,[2.5,97.5]),2).tolist()
    for name in ['seven','current']:
        samples=pairs[p,name]
        grades=Counter(rating[k] for k,*_ in samples)
        counts={g:grades[g] for g in 'ABCDX'}
        for d in [500,1000]:
            counts[str(d)]=sum(rating[k]=='A' and 0<=ms<=d for k,ms,*_ in samples)
        c[name]=dict(**counts,lateFrames=sum(x[2] for x in samples),maxLateMs=max(x[3] for x in samples))
    results[p]=c
    print(p,c)
path=root/'blind-score.json'
if '--write' in sys.argv:path.write_text(json.dumps(results,indent=2)+'\n')
assert json.loads(path.read_text())==results
