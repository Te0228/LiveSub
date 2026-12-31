"""Causal experiment. Can textual stability predict when to accept the first two ASR characters?
Only uses recorded partial callbacks, not translations, onset estimates or future reads at decision time.
"""
from followup_report import root, results, replace, profiles
from asr import norm
import numpy as np
import re,json,sys

train=['development-pilot05','test-pilot06','reserve-pilot06','unheard-pilot09']

def read(build,profile):
    return list(map(json.loads,(results/f'{build}-{profile}.jsonl').read_text().splitlines()))

def observations(stream):
    prev=None
    history=[]
    for e in stream:
        if e['stage'] not in ('partial','final'):continue
        at=e['at']
        if prev is None or at-prev>100 or e['stage']=='final':
            history=[]
        prev=at
        if e['stage']=='final':continue
        text=norm(e['text'])
        word=text[:2]
        history.append((at,word))
        if len(word)!=2:continue
        count=1
        while count<len(history) and history[-1-count][1]==word:count+=1
        duration=at-history[-count][0]
        recent=[s for t,s in history if at-t<=180]
        form=[bool(re.fullmatch(p,word)) for p in ('[一-鿿]{2}','[ぁ-ん]{2}','[ァ-ヶー]{2}','[0-9]{2}')]
        # No lexical features, recording times, source-file identifiers or onset clocks.
        x=[1,*map(int,form),min(len(text)-2,3),min(duration/80,3),min(count-1,5)/2,
           min(at-history[0][0],600)/300,len(set(recent))/4,recent.count(word)/len(recent)]
        yield at,word,count,duration,x

def learn(rows,refs):
    samples=[]
    for row in rows:
        obs=list(observations(row['stages']))
        # Equal total weight per recording. Do not fit to the number of callback updates.
        for _,word,_,_,features in obs:
            samples.append((features,int(word==refs[row['id']]),1/len(obs)))
    x,y,wt=(np.asarray(z,dtype=float) for z in zip(*samples))
    w=np.zeros(x.shape[1])
    penalty=np.eye(len(w))*0.5
    penalty[0,0]=0
    for _ in range(16):
        p=1/(1+np.exp(-x@w))
        w-=np.linalg.solve((x.T*(wt*p*(1-p)))@x+penalty,x.T@(wt*(p-y))+penalty@w)
    return w

def choose(stream,w,delay=None,threshold=None):
    for at,word,reads,age,x in observations(stream):
        if reads<2:continue
        if threshold is not None:
            if 1/(1+np.exp(-np.dot(w,x)))<threshold:continue
        elif age<delay:continue
        return [at,word]
    return None

def run(label):
    refs={x['id']:norm(x['ja'])[:2] for x in map(json.loads,(root.parent/'16-japanese/results/references.jsonl').read_text().splitlines())}
    rows=[r for tag in train for r in read(tag,'2B')]
    train_ids={r['id'] for r in rows}
    vad={r['id']:r['vad'] for r in json.loads((results/'next-onset.json').read_text())}
    assert len(train_ids)==len(rows)==72 and not train_ids.intersection(vad)
    w=learn(rows,{k:refs[k] for k in train_ids})
    lines=['| 轨迹 | 接受规则 | 半秒内匹配 | 半秒内不匹配 | 仍等待 | 短测截止前匹配 | 起音前选中 |',
           '| --- | --- | ---: | ---: | ---: | ---: | ---: |']
    details=[]
    for profile in profiles:
        tracks=read('next-'+label,profile)
        assert len(tracks)==len(vad)==32 and list(vad)==[r['id'] for r in tracks]
        for kind,limits in [('delay',[0,20,40,80,120]),('threshold',[0.4,0.5,0.6,0.7,0.8])]:
            for limit in limits:
                text=('连续两次' if not limit else f'持续 ≥ {limit} ms') if kind=='delay' else f'得分 ≥ {limit:.1f}'
                selected=[]
                for row in tracks:
                    key=row['id']
                    choice=choose(row['stages'],w,**{kind:limit})
                    if choice:
                        at,word=choice
                        start=at-vad[key]
                        selected.append((start,start>=0 and word==refs[key]))
                    details.append([profile,kind,limit,key,choice])
                by500=[match for t,match in selected if t<=500]
                values=[profile,text,sum(by500),len(by500)-sum(by500),32-len(by500),
                        sum(m for t,m in selected),sum(t<0 for t,m in selected)]
                lines.append('| '+' | '.join(map(str,values))+' |')
    return '\n'.join(lines),{'weights':list(np.round(w,7)),'decisions':details}

if __name__=='__main__':
    table,data=run('pilot10')
    if '--preview' in sys.argv:print(table)
    else:
        path=results/'readiness.json'
        if '--write' in sys.argv:path.write_text(json.dumps(data,ensure_ascii=False)+'\n')
        assert json.loads(path.read_text())==data
        replace(root/'ALTERNATIVES.md','readiness',table,'--write' in sys.argv)
        print('Verified 72 training IDs, 32 disjoint development IDs and all gate decisions')
