"""Measure visible time for preselected error terms on known development examples."""
import json
from measure import results, profiles
from pathlib import Path

# Narrow diagnostic terms from the earlier full runs. Never feed them to the app.
errors = {1850:['新闻局','基斯特局','日本海警署','82118211'],
          1866:['乘客','乘务员'],1726:['事业']}
labels=['eight','pilot06','pilot08']

def measure(row):
    trace=row['trace']
    frames=trace['frames']
    stop=trace['stopMs']
    terms=errors[row['id']]
    times=[]
    for frame,following in zip(frames,frames[1:]+[dict(t=stop)]):
        assert frame['t']<=following['t']
        if frame['page'] and any(t in frame['text'] for t in terms):
            times.append((frame['t'],following['t']))
    return round(sum(end-start for start,end in times))

def score(label):
    by_profile={}
    for p in profiles:
        rows=list(map(json.loads,(results/f'whole-{label}-{p}.jsonl').read_text().splitlines()))
        assert [r['id'] for r in rows]==list(errors)
        by_profile[p]=[measure(r) for r in rows]
    return by_profile

def table():
    table=['| 版本 | 模型 | 基站相关错词 | 骑手相关错词 | “事业” | 三条累计 ms |',
           '| --- | --- | ---: | ---: | ---: | ---: |']
    for label in labels:
        for p,values in score(label).items():
            table.append('| '+' | '.join(map(str,['第八版' if label=='eight' else label,p,*values,sum(values)]))+' |')
    return '\n'.join(table)

if __name__=='__main__':
    print(table())
