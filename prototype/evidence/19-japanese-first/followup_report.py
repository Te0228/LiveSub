"""Recompute follow-up outcomes. Never combine development and fresh runs."""
from check import verify_files,stored
import sys
import followup
import followup_review
import unseen_score
import whole
import repair
import exposure
from measure import results,root,profiles,render,first
from score import metrics
from stage_report import stages
from asr import norm
import json
from uncertainty import describe

candidate='pilot10'

def summarize(group):
    name=candidate if group=='next' else 'pilot09'
    if group=='next':
        verify_files('next-review.lock')
        verify_files('next.lock')
        verify_files('next-'+name+'.lock')
        data,review=followup.score(name)
    else:
        verify_files('unheard-'+name+'.lock')
        data,review=unseen_score.verify(name)
    lines=[render(data),'',describe(data),'',followup_review.review(group,name),'']
    for p in profiles:
        samples=review[p][name]
        raw=data[p]['raw'][name]
        late=sum(r['lateFrames'] for r in raw)
        worst=max(r['maxLate'] for r in raw)
        lines.append(f"- {p} 的日语输入与参考开头按字面匹配 {samples['matched']}/32 条。输入帧超过 20 ms 的有 {late} 帧，最大迟到 {worst} ms。")
    return '\n'.join(lines)

def paths():
    offsets=stored('next-onset.json')
    lines=['| 版本 | 模型 | 可追溯 | 首屏日语首次出现 | 日语到中文事件 | 事件到绘制 | 首显 P50 在三个 VAD 阈值下 |',
           '| --- | --- | ---: | ---: | ---: | ---: | ---: |']
    for tag in ('seven','eight',candidate):
        for p in profiles:
            samples=list(map(json.loads,(results/f'next-{tag}-{p}.jsonl').read_text().splitlines()))
            spans=[]
            times=[[],[],[]]
            for sample,ref in zip(samples,offsets,strict=True):
                assert ref['id']==sample['id']
                span=stages(sample,ref['vad'])
                if span:spans.append(span)
                frame=first(sample)
                if frame:
                    for col,t in zip(times,ref['estimates'],strict=True):
                        if t is not None:col.append(round(frame['t']-t))
            title={'seven':'第七版','eight':'第八版'}.get(tag,tag)
            fields=[title,p,f'{len(spans)}/32']
            for col in zip(*spans):
                qs=metrics.quantiles(col)
                fields.append(f"{qs['p50']} / {qs['p95']}")
            fields.append(' / '.join(str(metrics.quantiles(c)['p50']) for c in times))
            lines.append('| '+' | '.join(fields)+' |')
    return '\n'.join(lines)

def prefix_budget():
    refs={s['id']:norm(s['ja']) for s in map(json.loads,(root.parent/'16-japanese/results/references.jsonl').read_text().splitlines())}
    data=stored('next-pilot10.json')
    lines=['| 模型 | 七版 P50 减半的期限 | 期限内曾匹配首字 | 期限内曾匹配前两字 | 短测内曾匹配前两字 |',
           '| --- | ---: | ---: | ---: | ---: |']
    for p in profiles:
        limit=metrics.quantiles([x['ms'] for x in data[p]['raw']['seven']])['p50']//2
        rows=list(map(json.loads,(results/f'next-{candidate}-{p}.jsonl').read_text().splitlines()))
        counts=[0,0,0]
        for row,clock in zip(rows,stored('next-onset.json'),strict=True):
            assert row['id']==clock['id']
            target=refs[row['id']]
            partials=[(e['at']-clock['vad'], norm(e['text'])) for e in row['stages']
                      if e['stage']=='partial' and e['at']>=clock['vad']]
            for i,(n,deadline) in enumerate(((1,limit),(2,limit),(2,float('inf')))):
                counts[i]+=any(t<=deadline and text.startswith(target[:n]) for t,text in partials)
        lines.append(f'| {p} | {limit} ms | '+' | '.join(f'{n}/{len(rows)}' for n in counts)+' |')
    return '\n'.join(lines)

def count_table():
    lines=['| 模型 | 录音 | pilot09 实际首屏 | ms | pilot10 实际首屏 | ms |',
           '| --- | ---: | --- | ---: | --- | ---: |']
    offsets={r['id']:r['vad'] for r in stored('unheard-onset.json')}
    for p in profiles:
        old={r['id']:first(r) for r in map(json.loads,(results/f'unheard-pilot09-{p}.jsonl').read_text().splitlines())}
        rows=list(map(json.loads,(results/f'count10-{p}.jsonl').read_text().splitlines()))
        assert [r['id'] for r in rows]==[1733,1994]
        for r in rows:
            key=r['id']
            a,b=old[key],first(r)
            assert r['profile']==p and a and b
            if key==1733:assert b['text']=='共有78'
            fields=[p,key,a['text'],round(a['t']-offsets[key]),b['text'],round(b['t']-offsets[key])]
            lines.append('| '+' | '.join(map(str,fields))+' |')
    return '\n'.join(lines)

def full():
    lines=['| 版本 | 模型 | 主题命中 | 词组命中 | 每百字回删 | 预计读不完（5 / 7 / 9 字每秒） | “事业”可见 ms | 错词合计 ms | chrF++ | BLEU-zh |',
           '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |']
    for tag in ('eight','pilot08',candidate):
        stats=whole.evaluate(tag)
        assert stats==stored(f'whole-{tag}.json')
        wrong=exposure.score(tag)
        for row in stats:
            p=row['profile']
            durations=wrong[p]
            short=' / '.join(f"{row['shortPct'][str(n)]}%" for n in (5,7,9))
            fields=['第八版' if tag=='eight' else tag,p,str(row['firstTopicMs']['n'])+'/3',str(row['topicHits'])+'/9',
                     row['erasedPer100'],short,durations[-1],sum(durations),row['chrFpp'],row['bleu']]
            lines.append('| '+' | '.join(map(str,fields))+' |')
    return '\n'.join(lines)

def replace(path,section,body,write):
    start=f'<!-- carry-{section}:begin -->'
    end=f'<!-- carry-{section}:end -->'
    before,rest=path.read_text().split(start)
    old,after=rest.split(end)
    table='\n\n'+body+'\n\n'
    if write:path.write_text(before+start+table+end+after)
    else:assert old==table,(path,section)

def verify(write=False,dev_only=False):
    verify_files('review-method.lock')
    verify_files('exposure.lock')
    doc=root/'FOLLOWUP.md'
    replace(doc,'development',summarize('unheard'),write)
    replace(doc,'counts',count_table(),write)
    if dev_only:return
    new=summarize('next')
    replace(doc,'next',new,write)
    replace(doc,'paths',paths(),write)
    replace(doc,'prefix',prefix_budget(),write)
    replace(doc,'whole',full(),write)
    verify_files('repair.lock')
    replace(doc,'repair',repair.table(),write)
    replace(root.parents[2]/'README.md','next',new.split('\n\n')[0],write)

if __name__=='__main__':
    verify('--write' in sys.argv,'--development' in sys.argv)
    print('Verified follow-up methodology, traces, annotations and displayed summaries')
