"""Simulate immediate versus delayed local revisions on the same 48 ASR histories.

This is a diagnostic of Japanese *characters*, with a separate recording clock,
never a subtitle or translation metric. Reference and speech onset are for scoring.
"""
import json
from asr import root,results,norm,metrics

def simulate(row,first_needed,replace_needed,freeze=False,retract=0):
    changes={t+row['vad']:norm(s) for t,s,_ in row['hist']}
    last=visible=pending=''
    run=disagree=0
    events=[]
    for now in range(80,80*row['steps']+1,80):
        last=changes.get(now,last)
        current=last[:2] if len(last)>=2 else ''
        if pending!=current:
            pending=current
            run=0
        run+=1
        disagree=disagree+1 if visible and current!=visible else 0
        if retract and disagree>=retract and (not current or run<replace_needed):
            visible=''
            events.append((now,visible))
        if not current or current==visible:continue
        if (not visible and run>=first_needed) or (visible and not freeze and run>=replace_needed):
            disagree=0
            visible=current
            events.append((now,visible))
    return events

def summarize():
    refs={x['id']:norm(x['ja'])[:2] for x in map(json.loads,(root.parent/'16-japanese/results/references.jsonl').read_text().splitlines())}
    rows=list(map(json.loads,(results/'asr-sense.jsonl').read_text().splitlines()))
    scores={}
    for name,args in [('1/1',(1,1)),('2/2',(2,2)),('3/3',(3,3)),('2/1',(2,1)),('1/2',(1,2)),('2/锁定',(2,2,True)),('2/2 · 一次冲突撤回',(2,2,False,1)),('2/2 · 两次冲突撤回',(2,2,False,2))]:
        details=[]
        for row in rows:
            start=row['vad']
            key=row['id']
            events=[(t-start,s) for t,s in simulate(row,*args)]
            ref=refs[key]
            wrong=correct=0
            for (t,s),(end,_) in zip(events,events[1:]+[(2000,'')]):
                duration=max(0,end-max(0,t))
                if s==ref:correct+=duration
                elif s:wrong+=duration
            assert 0<=correct+wrong<=2000
            # Last-change time for a correct pair which stays through the end.
            stable=max(0,events[-1][0]) if events and events[-1][1]==ref else None
            details.append(dict(id=key,first=events[0][0] if events else None,stable=stable,
                                correct=correct,wrong=wrong,hides=sum(not s for t,s in events),changes=max(0,len(events)-1)))
        scores[name]=dict(first=metrics.quantiles(d['first'] for d in details),stable=metrics.quantiles(d['stable'] for d in details),
            early=sum(d['first'] is not None and d['first']<0 for d in details),
            correct=sum(d['correct'] for d in details),wrong=sum(d['wrong'] for d in details),
            hides=sum(d['hides'] for d in details),changes=sum(d['changes'] for d in details),details=details)
    return scores

def table(scores):
    lines=['| 首次 / 改写所需读数 | 首显 P50 | 起音前已出字 | 窗末对上 | 对上且保持 P50 | 正确秒数 | 错误秒数 | 变化总数 | 其中撤回 |',
           '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |']
    for name,row in scores.items():
        lines.append(f"| {name} | {row['first']['p50']} | {row['early']} | {row['stable']['n']}/48 | {row['stable']['p50']} | {row['correct']/1000:.2f} | {row['wrong']/1000:.2f} | {row['changes']} | {row['hides']} |")
    return '\n'.join(lines)

if __name__=='__main__':
    scores=summarize()
    (results/'revision.json').write_text(json.dumps(scores,indent=2,ensure_ascii=False)+'\n')
    print(table(scores))
