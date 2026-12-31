"""Same first translated frame and percentiles as v8, on fixed ordered groups."""
from pathlib import Path
import hashlib
import json
import sys
from choose import select

root = Path(__file__).resolve().parent
prior = root.parent/'18-japanese-latency'
sys.path.insert(0, str(prior))
from holdout import first, profiles
from paired import comparison

results = root/'results'
manifest = (root/'split.json').read_bytes()
assert hashlib.sha256(manifest).hexdigest() == '4b22b298d66efe63dbdf6f9fa1217cfb9c47b649d18666d8d28e356818a88243'
groups = json.loads(manifest)
assert select() == groups
assert not (set(groups['test']+groups['reserve']) & set(groups['excluded']))
assert len(set(groups['test']+groups['reserve'])) == 32
assert set(groups['development']).issubset(groups['excluded'])

def read(group, label, profile):
    ids = groups[group]
    path = results/f'{group}-{label}-{profile}.jsonl'
    if group=='development' and label in ('seven','eight'):
        old = 'base' if label=='seven' else 'latest'
        path = prior/'results'/f'holdout-{old}-{profile}.jsonl'
    onsets = json.loads((results/f'{group}-onset.json').read_text())
    rows = list(map(json.loads, path.read_text().splitlines()))
    assert [r['id'] for r in rows] == [r['id'] for r in onsets] == ids
    output = []
    for r, start in zip(rows,onsets,strict=True):
        assert r['profile']==profile and r['stages'] and r['trace']['frames']
        assert start['vad'] is not None and start['vad'] == start['estimates'][1]
        frame = first(r)
        ms = round(frame['t'] - start['vad']) if frame else None
        output.append(dict(id=r['id'], ms=ms, text=frame['text'] if frame else None,
                           lateFrames=r['framesLate'], maxLate=r['maxLateMs']))
    return output

def evaluate(group, label):
    data = {}
    for profile in profiles:
        raw = {k:read(group,k,profile) for k in ('seven','eight',label)}
        def times(key): return [r['ms'] for r in raw[key]]
        pairs = {k: comparison(times(k),times(label)) for k in ('seven','eight')}
        for values in pairs.values():
            a,b = values['before'],values['after']
            values['reduction'] = round(100*(1-b['p50']/a['p50']),2)
            values['half'] = b['p50']*2<=a['p50'] and b['n']>=a['n']
        data[profile] = dict(raw=raw, pairs=pairs)
    return data

def render(data):
    lines = ['| Qwen3.5 | 第七版 P50 | 第八版 P50 | 新版 P50 | 较七版降幅 | 较八版降幅 | P95（七 → 新） | 常规中位数（七 → 新） | 1 秒内（七 → 新） | 更快 / 可配对 |',
             '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |']
    for p, result in data.items():
        a,b = [result['pairs'][k] for k in ('seven','eight')]
        x,y,z = a['before'],b['before'],a['after']
        n = len(x['values'])
        lines.append(f"| {p} | {x['p50']} ({x['n']}/{n}) | {y['p50']} ({y['n']}/{n}) | "
                     f"{z['p50']} ({z['n']}/{n}) | {a['reduction']:.1f}% | {b['reduction']:.1f}% | "
                     f"{x['p95']} → {z['p95']} | {x['median']} → {z['median']} | "
                     f"{x['within1s']} → {z['within1s']} | {a['faster']}/{a['matched']} |")
    return '\n'.join(lines)

if __name__ == '__main__':
    group,label = sys.argv[1:3]
    data = evaluate(group,label)
    print(render(data))
    for p, result in data.items():
        for a,b,c in zip(*result['raw'].values(),strict=True):
            print(p, c['id'], *[str(x['ms'])+' '+str(x['text']) for x in (a,b,c)])
    if '--write' in sys.argv:
        (results/f'{group}-{label}.json').write_text(json.dumps(data, ensure_ascii=False,indent=2)+'\n')
