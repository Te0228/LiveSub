"""Retain every input and the original first frames. Only vary the independent VAD threshold."""
from measure import results,profiles,first
from score import metrics
import json

def table():
    lines=['| VAD | 模型 | 可估计起点 | 第七版 | 第八版 | pilot08 | 较七版降幅 | 起音前首显（七 / 八 / 新） |',
           '| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |']
    reference = json.loads((results/'unheard-onset.json').read_text())
    for idx,threshold in enumerate(['0.35','0.50','0.65']):
        for p in profiles:
            values=[]
            early=[]
            for version in ['seven','eight','pilot08']:
                rows=list(map(json.loads,(results/f'unheard-{version}-{p}.jsonl').read_text().splitlines()))
                times=[]
                for sample,ref in zip(rows,reference,strict=True):
                    assert sample['id']==ref['id']
                    frame=first(sample)
                    start=ref['estimates'][idx]
                    if frame and start is not None:times.append(round(frame['t']-start))
                values.append(metrics.quantiles(times)['p50'])
                early.append(sum(t<0 for t in times))
            count=sum(r['estimates'][idx] is not None for r in reference)
            before,prior,after=values
            lines.append(f"| {threshold} | {p} | {count}/32 | {before} | {prior} | {after} | {100*(1-after/before):.1f}% | "+' / '.join(map(str,early))+' |')
    return '\n'.join(lines)

if __name__=='__main__':print(table())
