"""Score the short, first-page-only holdout with neither source-only nor later pages credited."""
import json

from score import root, results, profiles, metrics
from paired import comparison


def evaluate():
    refs = list(map(json.loads,(metrics.previous/'results/references.jsonl').read_text().splitlines()))
    ids = [refs[i]['id'] for i in range(37,283,35)]
    assert len(ids) == 8 and all(str(i) not in metrics.anchors for i in ids)
    assert not set(map(str,ids)) & set(json.loads((root/'fresh-anchors.json').read_text()))
    offsets = json.loads((results/'holdout-onset.json').read_text())
    assert [r['id'] for r in offsets] == ids and all(s['vad'] is not None for s in offsets)
    out = {}
    for p in profiles:
        versions = []
        for prefix in ['holdout-base','holdout-latest']:
            samples = list(map(json.loads,(results/f'{prefix}-{p}.jsonl').read_text().splitlines()))
            assert [s['id'] for s in samples] == ids
            assert all(s['profile']==p and s['stages'] for s in samples)
            records = []
            for sample,vad in zip(samples,offsets,strict=True):
                frame = first(sample)
                delay = round(frame['t'] - vad['vad']) if frame else None
                records.append(dict(id=sample['id'],ms=delay,text=frame['text'] if frame else None,
                                    lateFrames=sample['framesLate'],maxLate=sample['maxLateMs']))
            versions.append(records)
        scores = comparison(*[[item['ms'] for item in version] for version in versions])
        out[p] = dict(baseline=versions[0],current=versions[1],scores=scores)
    return out


def first(sample):
    for frame in sample['trace']['frames']:
        if not frame['page'] or sum('一'<=ch<='鿿' for ch in frame['text']) < 2:
            continue
        segment = int(frame['page'].split('/')[0])
        if any(e['segment']==segment and e['ms']<=frame['t']+1 and
               e['translated'] and frame['text'] in e['translated'] for e in sample['events']):
            return frame


def render(d):
    rows = ['| 模型 | 首显 P50（命中） | 降幅 | 首显 P95 | 常规中位数 | 一秒内首显 | 配对更快 |',
            '| --- | ---: | ---: | ---: | ---: | ---: | ---: |']
    for p, pair in d.items():
        score = pair['scores']
        a,b = score['before'],score['after']
        rows.append(f"| {p} | {a['p50']} ({a['n']}/8) → {b['p50']} ({b['n']}/8) | "
                    f"{100*(1-b['p50']/a['p50']):.1f}% | {a['p95']} → {b['p95']} | "
                    f"{a['median']} → {b['median']} | {a['within1s']}/8 → {b['within1s']}/8 | "
                    f"{score['faster']}/{score['matched']} |")
    return rows


if __name__=='__main__':
    data = evaluate()
    print(*render(data),sep='\n')
