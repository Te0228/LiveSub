"""Two development failures, full-length playback. Trace every shown term and final transcript."""
import json
from measure import results,root,first,profiles
terms={1733:(['提议','建议','提案','提言'],['低语','低言','低减','减税']),
       1746:(['植物'],['食物','职场'])}
def table():
    assert (root/'unheard-whole.cjs').read_text()==(root/'whole.cjs').read_text().replace('../16-japanese/work/corpus','work/unheard')
    starts={r['id']:r['vad'] for r in json.loads((results/'unheard-onset.json').read_text())}
    lines=['| 录音 | 模型 | 首屏及 ms | 首次命中目标词 ms | 已知错词可见 ms | 所有定稿拼接 |',
           '| --- | --- | --- | ---: | ---: | --- |']
    for p in profiles:
        records=list(map(json.loads,(results/f'repair-pilot10-{p}.jsonl').read_text().splitlines()))
        assert [x['id'] for x in records]==list(terms)
        for row in records:
            key=row['id']
            assert row['profile']==p and row['trace']['stopMs']>=row['durationMs']
            a,b=terms[key]
            incorrect=0
            found='未命中'
            frames=row['trace']['frames']
            onset=starts[key]
            for state,next_frame in zip(frames,frames[1:]+[{'t':row['trace']['stopMs']}]):
                if not state['page']:continue
                dt=next_frame['t']-state['t']
                assert dt>=0
                if any(e in state['text'] for e in b):incorrect+=dt
                if found=='未命中' and dt>=100 and any(e in state['text'] for e in a):
                    segment=int(state['page'].split('/')[0])
                    if any(e['segment']==segment and e['ms']<=state['t']+1 and e['translated'] and
                           state['text'] in e['translated'] for e in row['events']):
                        found=round(state['t']-onset)
            start=first(row)
            lead=f"{start['text']} · {round(start['t']-onset)}" if start else '未命中'
            final=' / '.join(e['translated'] or '无中文定稿' for e in row['events'] if e['isFinal'])
            lines.append('| '+' | '.join(map(str,[key,p,lead,found,round(incorrect),final or '没有定稿事件']))+' |')
    return '\n'.join(lines)
if __name__=='__main__':print(table())
