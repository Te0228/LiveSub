"""Audio time only. Instant and consecutive matches are diagnostics, not production decisions."""
import json,sys
from asr import norm,root,results,metrics

def score(group):
    refs={x['id']:norm(x['ja'])[:2] for x in map(json.loads,(root.parent/'16-japanese/results/references.jsonl').read_text().splitlines())}
    rows=list(map(json.loads,(results/f'acoustic-{group}.jsonl').read_text().splitlines()))
    assert [x['id'] for x in rows]==[x['id'] for x in json.loads((results/f'{group}-wav.json').read_text())]
    assert all(x['configs']==rows[0]['configs'] and 19<=len(x['hist'])<=20 for x in rows)
    configs=rows[0]['configs']
    out=[]
    for i,config in enumerate(configs):
        samples=[]
        for row in rows:
            text=refs[row['id']]
            prev=None
            first=second=None
            for frame in row['hist']:
                s=norm(frame[i+1][0])[:2]
                if len(s)==2:
                    if not first:first=(frame[0],s==text)
                    if prev==s and not second:second=(frame[0],s==text)
                prev=s
            samples.append((first,second))
        fields=[' / '.join(map(str, config))]
        for j,t in [(0,369),(1,369),(1,391),(1,500)]:
            outcomes=[r[j][1] for r in samples if r[j] and r[j][0]<=t]
            fields.append(f'{sum(outcomes)} + {len(outcomes)-sum(outcomes)}')
        out.append('| '+' | '.join(fields)+' |')
    for deadline in (369,391,500):
        match=[any(frame[0]<=deadline and any(norm(s).startswith(refs[r["id"]]) for s,_ in frame[1:]) for frame in r['hist']) for r in rows]
        out.append((deadline,sum(match)))
    return out
if __name__=='__main__':
    for line in score(sys.argv[1]):print(line)
