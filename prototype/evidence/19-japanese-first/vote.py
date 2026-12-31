"""Development-only. Can agreement across left contexts/endpoint treatments help?
Exactly one vote per acoustic configuration. References never enter the choice."""
from collections import Counter
from followup_report import replace
from asr import norm,results,root
import json,sys

def accept(trace,quorum,repeat,serial=False):
    streak=0
    last=None
    available=0
    for moment,*modes in trace:
        if serial and moment<available:continue
        available=moment+sum(cost for _,cost in modes) if serial else moment
        votes=Counter(norm(text)[:2] for text,_ in modes if len(norm(text))>=2)
        top=votes.most_common(2)
        clear=top and top[0][1]>=quorum and (len(top)==1 or top[1][1]<top[0][1])
        word=top[0][0] if clear else None
        streak=streak+1 if word and last==word else int(bool(word))
        if streak>=repeat:return word,available
        last=word
    return None,None

def table():
    rows=list(map(json.loads,(results/'acoustic-next.jsonl').read_text().splitlines()))
    assert [r['id'] for r in rows]==[x['id'] for x in json.loads((root/'next.json').read_text())]
    refs={x['id']:norm(x['ja'])[:2] for x in map(json.loads,(root.parent/'16-japanese/results/references.jsonl').read_text().splitlines())}
    result=['| 票数下限 | 连续轮次 | 369 ms | 391 ms | 500 ms | 串行 500 ms |','| ---: | ---: | ---: | ---: | ---: | ---: |']
    for n in [1,2]:
        for k in [2,4,6,8]:
            fields=[str(k),str(n)]
            for t,serial in [(369,False),(391,False),(500,False),(500,True)]:
                hits=[]
                for r in rows:
                    word,at=accept(r['hist'],k,n,serial)
                    if word and at<=t:hits.append(word==refs[r['id']])
                fields.append(f'{sum(hits)} + {len(hits)-sum(hits)}')
            result.append('| '+' | '.join(fields)+' |')
    return '\n'.join(result)

if __name__=='__main__':
    if '--preview' in sys.argv:print(table())
    else:
        replace(root/'ALTERNATIVES.md','vote',table(),'--write' in sys.argv)
        print('Verified voting simulation')
