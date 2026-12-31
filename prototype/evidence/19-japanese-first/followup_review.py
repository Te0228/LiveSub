"""Apply the frozen rubric to the independent follow-up or to a development retest."""
import json,hashlib,sys
from collections import Counter
from measure import first,profiles,results,root
from screen_review import meanings

def collect(group,tag):
    refs={r['id']:r for r in map(json.loads,(root.parent/'16-japanese/results/references.jsonl').read_text().splitlines())}
    offsets=json.loads((results/f'{group}-onset.json').read_text())
    samples={}
    pairs={}
    for p in profiles:
        versions=['seven','eight',tag] if group=='next' else ['pilot08',tag]
        for name in versions:
            rows=list(map(json.loads,(results/f'{group}-{name}-{p}.jsonl').read_text().splitlines()))
            sequence=[]
            for row,ref in zip(rows,offsets,strict=True):
                assert row['id']==ref['id'] and row['profile']==p
                frame=first(row)
                if frame:
                    key=(row['id'],frame['text'])
                    samples[key]={k:refs[row['id']][k] for k in ('id','ja','zh')}|{'screen':frame['text']}
                    sequence.append((key,round(frame['t']-ref['vad'])))
                else:sequence.append((None,None))
            pairs[p,name]=sequence
    def order(key):return hashlib.sha256(f'livesub-masked:{key[0]}:{key[1]}'.encode()).digest()
    return {k:samples[k] for k in sorted(samples,key=order)},pairs

def review(group,tag,mode='table'):
    samples,pairs=collect(group,tag)
    previous={}
    if group=='unheard':
        for r in map(json.loads,(results/'reviews.jsonl').read_text().splitlines()):
            previous[r['id'],r['screen']]=r['grade'],r['reason']
    path=results/f'review-{group}-{tag}.jsonl'
    missing=[s for k,s in samples.items() if k not in previous]
    if mode=='mask':
        print(len(missing),'new items')
        seen=set()
        for i,r in enumerate(missing,1):
            key=r['id']
            if key not in seen:print(key,r['ja'],r['zh'])
            seen.add(key)
            print(i,key,r['screen'])
        return
    if mode=='label':
        annotations=[]
        notes=(root/f'work/labels-{group}-{tag}.txt').read_text().splitlines()
        for i,(line,item) in enumerate(zip(notes,missing,strict=True),1):
            idx,grade,reason=line.split(' ',2)
            assert str(i)==idx and grade in 'ABCD' and len(grade)==1 and reason
            annotations.append(item|dict(grade=grade,reason=reason))
        with path.open('x') as out:
            for record in annotations:print(json.dumps(record,ensure_ascii=False),file=out)
    reviewed=list(map(json.loads,path.read_text().splitlines()))
    for r,item in zip(reviewed,missing,strict=True):
        assert r['grade'] in ('A','B','C','D') and r['reason']
        assert item=={k:v for k,v in r.items() if k not in ('grade','reason')}
        previous[r['id'],r['screen']]=r['grade'],r['reason']
    previous[None]=('X','')
    lines=['| 模型 | 版本 | 有信息且相符 | 仅提示 | 明显错误 | 不确定 | 无首屏 | 500 ms 内有信息且相符 | 1 秒内有信息且相符 |',
           '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |']
    for (p,name),sequence in pairs.items():
        assert len(sequence)==32
        counts=Counter(previous[k][0] for k,t in sequence)
        within=[sum(previous[k][0]=='A' and 0<=t<=limit for k,t in sequence) for limit in (500,1000)]
        title={'seven':'第七版','eight':'第八版'}.get(name,name)
        lines.append('| '+' | '.join(map(str,[p,title,*[counts[k] for k in meanings],*within]))+' |')
    return '\n'.join(lines)

if __name__=='__main__':print(review(*sys.argv[1:]) or '')
