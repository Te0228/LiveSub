"""Re-score from the renderer logs. --write updates only delimited table sections."""
from measure import root, results, evaluate, render, profiles
from asr import summary
from audit import audit
from consensus import simulate
from uncertainty import describe
import whole
import unseen_score
import retest
import exposure,stage_report,revision,screen_review,sensitivity
import json,sys,hashlib

attempts=[('test','pilot04','第一组首次'),('test','pilot06','第一组复测'),('reserve','pilot06','第二组首次'),('unheard','pilot08','第三组首次')]
def stored(name):
    return json.loads((results/name).read_text())

def verify_files(path):
    for line in (results/path).read_text().splitlines():
        digest, name=line.split('  ',1)
        assert hashlib.sha256((root/name).read_bytes()).hexdigest()==digest,name

def verify():
    assert summary()==stored('asr.json')
    assert simulate()==stored('consensus.json')
    assert retest.retest()==stored('probe07.json')
    for profile in profiles:
        from measure import first
        trial=list(map(json.loads,(results/f'probe08-{profile}.jsonl').read_text().splitlines()))
        assert [(r['id'],first(r)['text']) for r in trial]==[(1979,'福克兰'),(1946,'取消')]
    for file in ('review-method.lock','exposure.lock','breakdown.lock','unheard.lock','unheard-pilot08.lock','baselines.sha256','checkpoints.sha256','test-pilot04.lock','reserve-pilot06.lock'):
        verify_files(file)
    revised=revision.summarize()
    assert revised==stored('revision.json')
    tables={'sensitivity':sensitivity.table(),'stages':stage_report.table(),'review':screen_review.table(),'revision':revision.table(revised)}
    headers=['| 批次 | 模型 | 第七版 → 本次的日语前缀匹配 | 本次短提示 | 本次匹配且非短提示 | 首次喂帧迟到总数 / 最大迟到 ms |',
             '| --- | ---: | ---: | ---: | ---: | ---: |']
    cases=['| 录音 | 模型 | 原文开头 | 首屏对应日语 | 实际首屏 | 七 / 八 / 新（ms） |',
           '| --- | --- | --- | --- | --- | ---: |']
    for group,label,title in attempts:
        if group=='unheard':
            data,checks=unseen_score.verify(label)
        else:
            data=evaluate(group,label)
            checks=audit(group,label)
        assert data==stored(f'{group}-{label}.json')
        key=f'{group}-{label}'
        tables[key]=render(data)
        tables[key+'-uncertainty']=describe(data)
        assert checks==stored(f'audit-{group}-{label}.json')
        for p in profiles:
            a,b=checks[p]['seven'],checks[p][label]
            measured=data[p]['raw'][label]
            n=len(measured)
            headers.append(f"| {title} | {p} | {a['matched']}/{n} → {b['matched']}/{n} | {b['cues']}/{n} | "
                           f"{b['matchingNonCue']}/{n} | {sum(r['lateFrames'] for r in measured)} / {max(r['maxLate'] for r in measured)} |")
            if group not in ('reserve','unheard'):continue
            if group=='unheard' and p==profiles[0]:
                tables['cases']='\n'.join(cases)
                cases=cases[:2]
            for i,row in enumerate(b['details']):
                times=' / '.join(str(v[i]['ms']) if v[i]['ms'] is not None else '未命中' for v in data[p]['raw'].values())
                cases.append(f"| {row['id']} | {p} | {row['reference'][:12]} | {row['source'] or '—'} | {row['text'] or '—'} | {times} |")
    tables['newcases']='\n'.join(cases)
    tables['audit']='\n'.join(headers)
    rows=['| 开发版本 | 0.8B P50 | 降幅 | 2B P50 | 降幅 |','| --- | ---: | ---: | ---: | ---: |']
    for i in range(1,6):
        tag=f'pilot{i:02}'
        values=evaluate('development',tag)
        assert values==stored(f'development-{tag}.json')
        parts=[d['pairs']['seven'] for d in values.values()]
        rows.append(f'| {tag} | '+' | '.join(f"{a['after']['p50']} | {a['reduction']:.1f}%" for a in parts)+' |')
    tables['pilots']='\n'.join(rows)
    return tables

def full():
    rows=['| 版本 | 模型 | 主题词命中 | 9 个词组命中 | 每百字回删 | 7 字/秒读不完 | CER | chrF++ | BLEU-zh |',
          '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |']
    for label,title in [('eight','第八版'),('pilot06','pilot06'),('pilot08','pilot08')]:
        reports=whole.evaluate(label)
        assert reports==stored(f'whole-{label}.json')
        for r in reports:
            rows.append(f"| {title} | {r['profile']} | {r['firstTopicMs']['n']}/3 | {r['topicHits']}/9 | "
                        f"{r['erasedPer100']} | {r['shortPct']['7']}% | {r['cer']}% | {r['chrFpp']:.2f} | {r['bleu']:.2f} |")
    return '\n'.join(rows)

def output(tables, write):
    for name,table in tables.items():
        files=[root/('DESIGN.md' if name=='revision' else 'README.md')]
        if name in ('test-pilot04','reserve-pilot06','unheard-pilot08'):files.append(root.parents[2]/'README.md')
        for f in files:
            begin=f'<!-- ja19-{name}:begin -->'
            end=f'<!-- ja19-{name}:end -->'
            first,rest=f.read_text().split(begin)
            middle,last=rest.split(end)
            expected='\n\n'+table+'\n\n'
            if write:f.write_text(first+begin+expected+end+last)
            else:assert expected==middle,(f,name)
if __name__=='__main__':
    tables=verify()
    if '--short' not in sys.argv:
        tables['whole']=full()
        tables['exposure']=exposure.table()
    output(tables,'--write' in sys.argv)
    print('Verified locked inputs, real first-draw traces, ASR analyses and documentation',list(tables))
