"""Recalculate the R&D-only trials and verify the rendered tables."""
from followup_report import first,replace,profiles,root,results
from acoustic import score
from rescore_report import tables
import sys,json,re

def retry():
    onsets={r['id']:r['vad'] for r in json.loads((results/'next-onset.json').read_text())}
    def load(label,p):
        return {r['id']:r for r in map(json.loads,(results/f'{label}-{p}.jsonl').read_text().splitlines())}
    ids=[i for i,r in load('next-pilot10','2B').items() if any(re.search('[ァ-ヶー]{3,}',s.get('text','')) for s in r['stages'])]
    lines=['| 档位 | 录音 | pilot10 首屏 | ms | 实验首屏 | ms | 受限重试次数 |',
           '| --- | ---: | --- | ---: | --- | ---: | ---: |']
    for p in profiles:
        previous=load('next-pilot10',p)
        current=load('retry',p)
        assert list(current)==ids and len(current)==7
        for i,r in current.items():
            a,b=first(previous[i]),first(r)
            assert a and b and r['profile']==p
            times=sum(x['stage']=='japaneseRetry' for x in r['stages'])
            fields=[p,i,a['text'],round(a['t']-onsets[i]),b['text'],round(b['t']-onsets[i]),times]
            lines.append('| '+' | '.join(map(str,fields))+' |')
    return '\n'.join(lines)

def render(write):
    doc=root/'ALTERNATIVES.md'
    acoustic=score('next')
    a=['| 过去原声 / 补尾 ms | 369 ms 首次 | 369 ms 连续 | 391 ms 连续 | 500 ms 连续 |',
       '| --- | ---: | ---: | ---: | ---: |',*acoustic[:-3],'',
       '事后从所有时间和配置里挑一次正确答案，在 '+ '、'.join(f'{k} ms 有 {v}/32 条' for k,v in acoustic[-3:])+'。']
    b=['| 语音 ms | 方案 | 数量 | 前两字 | 前四字 | 新增匹配 | 丢失匹配 | 重复 | 置信异常 | 解码 P50 / P95 ms |',
       '| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',tables()]
    replace(doc,'acoustic','\n'.join(a),write)
    replace(doc,'models','\n'.join(b),write)
    replace(doc,'retry',retry(),write)
if __name__=='__main__':
    render('--write' in sys.argv)
    print('Verified acoustic sweeps, paired recognition and retry experiment')
