"""Counterfactual for fixed first screens. Future text selects the source post hoc,
so no time here is a measured alternative caption or a universal bound."""
from followup_report import root,results,replace,profiles,first
from stage_report import stages
from uncertainty import p50
import json,sys

def read(f):
    return list(map(json.loads,(results/f).read_text().splitlines()))

def compare(build):
    offsets=json.loads((results/'next-onset.json').read_text())
    grades={(r['id'],r['screen']):r['grade'] for r in read(f'review-next-{build}.jsonl')}
    lines=['| 档位 | 计时终点 | P50 ms | 目标内有字 | 其中有正确具体信息 | 其中明显错误 |',
           '| --- | --- | ---: | ---: | ---: | ---: |']
    traces=[]
    for p in profiles:
        base=read(f'next-seven-{p}.jsonl')
        rows=read(f'next-{build}-{p}.jsonl')
        assert len(rows)==len(base)==len(offsets)==32
        limit=p50([round(first(r)['t']-o['vad']) for r,o in zip(base,offsets,strict=True)])/2
        records=[]
        for row,o in zip(rows,offsets,strict=True):
            assert row['id']==o['id'] and row['profile']==p
            frame=first(row)
            a,b,c=stages(row,o['vad'])
            assert a+b+c==round(frame['t']-o['vad'])
            grade=grades[row['id'],frame['text']]
            records.append({'id':row['id'],'profile':p,'grade':grade,'limit':limit,
                            'observed':a+b+c,'noPaint':a+b,'halfWait':a+b/2+c,'sourceOnly':a})
        traces.extend(records)
        for title,k in [('实测浮窗','observed'),('假设绘制零耗时','noPaint'),
                        ('假设确认和翻译耗时减半','halfWait'),('日文首次出现就显示','sourceOnly')]:
            inside=[r['grade'] for r in records if 0<=r[k]<=limit]
            fields=[p,title,p50([r[k] for r in records]),len(inside),inside.count('A'),inside.count('C')]
            lines.append('| '+' | '.join(map(str,fields))+' |')
    return '\n'.join(lines),traces

if __name__=='__main__':
    tag=sys.argv[1]
    table,data=compare(tag)
    if '--preview' in sys.argv:print(table)
    else:
        path=results/f'budget-{tag}.json'
        if '--write' in sys.argv:path.write_text(json.dumps(data,indent=2)+'\n')
        assert json.loads(path.read_text())==data
        replace(root/'ALTERNATIVES.md','budget'+tag,table,'--write' in sys.argv)
        print('Verified fixed-output timing counterfactuals',tag)
