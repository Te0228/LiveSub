"""Strict Japanese prefix signal. Neither this nor the ASR clock is a translation score."""
import json
import unicodedata
from pathlib import Path
from measure import results,profiles,root
from score import metrics

def norm(s):
    return ''.join(c for c in unicodedata.normalize('NFKC',s).lower() if c.isalnum())

def summary():
    refs={x['id']:norm(x['ja']) for x in map(json.loads,(root.parent/'16-japanese/results/references.jsonl').read_text().splitlines())}
    report={}
    ids=[]
    for mode in ('online','reazon','sense'):
        rows=list(map(json.loads,(results/f'asr-{mode}.jsonl').read_text().splitlines()))
        if not ids:ids=[row['id'] for row in rows]
        assert len(set(ids))==len(ids)==48 and ids==[row['id'] for row in rows]
        details=[]
        for row in rows:
            ref=refs[row['id']]
            entries=[(t,norm(s)) for t,s,c in row['hist'] if len(norm(s))>=2]
            first=entries[0] if entries else (None,None)
            correct=next((t for t,s in entries if s[:2]==ref[:2]),None)
            details.append(dict(id=row['id'],first=first[0],firstText=first[1],correct=correct,
                                aligned=bool(first[1] and ref.startswith(first[1][:2]))))
        report[mode]=dict(first=metrics.quantiles([r['first'] for r in details]),
                          correct=metrics.quantiles([r['correct'] for r in details]),
                          match=sum(r['aligned'] for r in details),
                          negative=sum(r['first'] is not None and r['first']<0 for r in details),
                          by500=sum(r['correct'] is not None and 0<=r['correct']<=500 for r in details),
                          by1000=sum(r['correct'] is not None and 0<=r['correct']<=1000 for r in details),
                          cost=sum(x['cost'] for x in rows),details=details)
    return report

if __name__=='__main__':
    d=summary()
    (results/'asr.json').write_text(json.dumps(d,indent=2,ensure_ascii=False)+'\n')
    for k,v in d.items():print(k,{s:t for s,t in v.items() if s!='details'})
