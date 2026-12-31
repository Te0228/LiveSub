"""Link the actual first rendered translation to its source, never the final or a later correction."""
from measure import results,first,profiles,groups,root
from asr import norm
import sys
import json

# A deliberately narrow list of low-information leads. This is not topic detection.
cues = set('これ それ ここ そこ ここは そこは この その これは それは これら それら まず まずは しかし そして したがって そこで つまり 次に そのため 例えば たとえば このよう そのよう このような そのような これにより 実に その結果'.split())
def audit(group,label):
    refs={r['id']:r for r in map(json.loads,(root.parent/'16-japanese/results/references.jsonl').read_text().splitlines())}
    data={}
    for profile in profiles:
        metrics={}
        for name in ('seven','eight',label):
            rows=list(map(json.loads,(results/f'{group}-{name}-{profile}.jsonl').read_text().splitlines()))
            assert [r['id'] for r in rows]==groups[group]
            details=[]
            for r in rows:
                frame=first(r)
                original=''
                if frame:
                    segment=int(frame['page'].split('/')[0])
                    original=next(e['original'] for e in r['events'] if e['segment']==segment and e['ms']<=frame['t']+1
                                  and e['translated'] and frame['text'] in e['translated'])
                source=norm(original)
                key=r['id']
                ref=refs[key]['ja']
                details.append(dict(id=key,source=original,reference=ref[:20],text=frame['text'] if frame else None,
                                    match=bool(source) and norm(ref).startswith(source),cue=source in cues))
            metrics[name]=dict(matched=sum(d['match'] for d in details),cues=sum(d['cue'] for d in details),
                               matchingNonCue=sum(d['match'] and not d['cue'] for d in details),
                               details=details)
        data[profile]=metrics
    return data

if __name__=='__main__':
    group,label=sys.argv[1:3]
    data=audit(group,label)
    for p,values in data.items():
        print(p,[(k,v['matched'],v['cues'],v['matchingNonCue'])for k,v in values.items()])
        for d in values[label]['details']:
            print(d['id'],d['reference'][:10],d['source'],d['text'],d['match'],d['cue'])
    if '--write' in sys.argv:
        (results/f'audit-{group}-{label}.json').write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n')
