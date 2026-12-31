"""Replay a single extra acoustic look without feeding any future words into the earlier decision."""
from followup_report import root,results,replace
from asr import norm
import json,sys

def table():
    refs={r['id']:norm(r['ja'])[:2] for r in map(json.loads,(root.parent/'16-japanese/results/references.jsonl').read_text().splitlines())}
    raw=list(map(json.loads,(results/'acoustic-next.jsonl').read_text().splitlines()))
    assert len(raw)==32
    pairs=[]
    for row in raw:
        assert row['configs'][0]==[640,160]
        hist=row['hist']
        readings=[norm(x[1][0])[:2] for x in hist]
        for i in range(1,len(hist)):
            if hist[i][0]>400:break
            if len(readings[i])==2 and readings[i]==readings[i-1]:
                assert hist[i+4][0]-hist[i][0]==80
                pairs.append((refs[row['id']],readings[i:i+5]))
                break
    lines=['| 再等 ms | 可比较 | 匹配 | 不匹配且有两字 | 不足两字 | 错转对 | 对转错或不足 |',
           '| ---: | ---: | ---: | ---: | ---: | ---: | ---: |']
    for delta in (0,20,40,80):
        values=[(a[0]==ref,a[delta//20]==ref,len(a[delta//20])<2) for ref,a in pairs]
        fields=[delta,len(pairs),sum(y for x,y,z in values),sum(not y and not z for x,y,z in values),
                sum(z for x,y,z in values),sum(y and not x for x,y,z in values),sum(x and not y for x,y,z in values)]
        assert sum(fields[2:5])==len(pairs)
        lines.append('| '+' | '.join(map(str,fields))+' |')
    return '\n'.join(lines)
if __name__=='__main__':
    if '--preview' in sys.argv:print(table())
    else:
        replace(root/'ALTERNATIVES.md','waiting',table(),'--write' in sys.argv)
        print('Verified fixed extra wait counterfactual')
