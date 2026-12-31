"""Ablation on recorded 80 ms decode ticks. No transcripts or onsets in the decision."""
import json
from asr import norm,results,root,metrics

def candidates(left,right):
    records=[]
    for r in (left,right):
        records.append({t+r['vad']:norm(s) for t,s,_ in r['hist']})
    a=b=last_a=last_b=''
    reads=[]
    # Histories store changes only. A repeated last hypothesis is still a read.
    assert left['steps']==right['steps']
    for now in range(80,80*(left['steps']+1),80):
        a,b=records[0].get(now,a),records[1].get(now,b)
        ab=len(a)>=2 and a[:2]==b[:2]
        aa=len(a)>=2 and a[:2]==last_a[:2]
        bb=len(b)>=2 and b[:2]==last_b[:2]
        lead=len(a)>=1 and len(b)>=1 and a[0]==b[0]
        reads.append((now, dict(sense=a[:2] if aa else None,reazon=b[:2] if bb else None,
                     agree=a[:2] if ab else None, parallel=a[:2] if ab or aa else None,
                     vote=a[:2] if ab or aa else b[:2] if bb and lead else None,
                     cautious=a[:2] if ab or (aa and lead) else b[:2] if bb and lead else None)))
        last_a,last_b=a,b
    return reads

def simulate():
    refs={x['id']:norm(x['ja']) for x in map(json.loads,(root.parent/'16-japanese/results/references.jsonl').read_text().splitlines())}
    modes=['sense','reazon','agree','parallel','vote','cautious']
    data={k:[] for k in modes}
    load=lambda k:list(map(json.loads,(results/f'asr-{k}.jsonl').read_text().splitlines()))
    for left,right in zip(load('sense'),load('reazon'),strict=True):
        assert left['id']==right['id'] and left['vad']==right['vad']
        reads=candidates(left,right)
        for k in modes:
            t,s=next(((ms,value[k]) for ms,value in reads if value[k]),(None,None))
            key=left['id']
            data[k].append(dict(id=key,ms=None if t is None else t-left['vad'],text=s,match=s==refs[key][:2]))
    report={}
    for k,rows in data.items():
        observed=[r['ms'] for r in rows if r['ms'] is not None]
        correct=[r['ms'] for r in rows if r['match'] and r['ms']>=0]
        report[k]=dict(first=metrics.quantiles(observed),correct=metrics.quantiles(correct),
                       early=sum(t<0 for t in observed),by500=sum(t<=500 for t in correct),rows=rows)
    return report

if __name__=='__main__':
    d=simulate()
    (results/'consensus.json').write_text(json.dumps(d,ensure_ascii=False,indent=2)+'\n')
    for k,v in d.items():print(k,{s:t for s,t in v.items() if s!='rows'})
