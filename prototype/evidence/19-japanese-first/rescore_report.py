"""Prefix diagnostics on paired raw PCM. Use the held-out recordings only as development data now."""
from asr import norm,root,results,metrics
import json,re
from acoustic import score

def load(name):
    return list(map(json.loads,(results/f'rescore-{name}.jsonl').read_text().splitlines()))

def tables():
    refs={x['id']:norm(x['ja']) for x in map(json.loads,(root.parent/'16-japanese/results/references.jsonl').read_text().splitlines())}
    index=json.loads((results/'rescore-inputs.json').read_text())
    assert len(index)==len(set(r['id'] for r in index))==37
    baseline=load('sense')
    assert [r['id'] for r in index]==[r['id'] for r in baseline]
    data=[]
    for mode,label in [('sense','SenseVoice'),('turbo','短窗无时间戳'),('timed','短窗带时间戳'),('padded','6.4 秒带时间戳')]:
        current=load(mode)
        assert [r['id'] for r in index]==[r['id'] for r in current]
        for ms in [600,1200,2400,4800]:
            samples=[]
            for x,y,inf in zip(baseline,current,index,strict=True):
                if inf['group']!='next':continue
                assert [w[0] for w in x['windows']]==[w[0] for w in y['windows']]
                target=refs[x['id']]
                for a,b in zip(x['windows'],y['windows'],strict=True):
                    if a[0]!=ms:continue
                    source=norm(b[1])
                    def match(text,n):return text.startswith(target[:n])
                    old,now=match(norm(a[1]),2),match(source,2)
                    samples.append([now,match(source,4),now and not old,old and not now,
                                    bool(re.search(r'(.{2,})\1\1',source)),None in b,b[2]])
            *cols,times=zip(*samples)
            qs=metrics.quantiles(times)
            data.append([ms,label,len(samples),*map(sum,cols),f"{qs['p50']} / {qs['p95']}"])
    return '\n'.join('| '+' | '.join(map(str,cols))+' |' for cols in sorted(data,key=lambda r:r[0]))
if __name__=='__main__':
    print(tables())
