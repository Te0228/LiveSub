"""Decompose the critical path without summing unrelated quantiles or inferring causality."""
import json
from measure import results, profiles, first
from asr import norm
from score import metrics

def stages(row,onset):
    frame=first(row)
    if not frame:return None
    segment=int(frame['page'].split('/')[0])
    event=next(e for e in row['events'] if e['segment']==segment and e['ms']<=frame['t']+1 and
               e['translated'] and frame['text'] in e['translated'])
    original=norm(event['original'])
    # A ja topic can be part of a longer clause. This is its earliest literal
    # occurrence in an ASR hypothesis, not the time it became safe to translate.
    first_at=next((s['at'] for s in row['stages'] if s['at']<=event['ms'] and
                   s['stage'] in ('partial','final') and original and norm(s['text']).startswith(original)),None)
    if first_at is None:return None
    return [first_at-onset,event['ms']-first_at,round(frame['t']-event['ms'])]

def table():
    rows=['| 版本 | 模型 | 可追溯首屏 | 听到首屏输入 | 到译文事件 | 事件到绘制 |',
          '| --- | --- | ---: | ---: | ---: | ---: |']
    offsets=json.loads((results/'unheard-onset.json').read_text())
    for label,title in [('seven','第七版'),('eight','第八版'),('pilot08','pilot08')]:
        for p in profiles:
            samples=list(map(json.loads,(results/f'unheard-{label}-{p}.jsonl').read_text().splitlines()))
            paths=[]
            for sample,start in zip(samples,offsets,strict=True):
                assert sample['id']==start['id']
                path=stages(sample,start['vad'])
                if path:paths.append(path)
            cells=[title,p,f'{len(paths)}/{len(samples)}']
            for col in zip(*paths):
                agg=metrics.quantiles(col)
                cells.append(f"{agg['p50']} / {agg['p95']}")
            rows.append('| '+' | '.join(cells)+' |')
    return '\n'.join(rows)
if __name__=='__main__':print(table())
