"""Verify actual first frames and a separate, non-timed scheduling replay."""
from followup_report import root,results,first,profiles,replace
import json,sys,subprocess

def report():
    vad=next(r['vad'] for r in json.loads((results/'next-onset.json').read_text()) if r['id']==1898)
    table=['| Qwen3.5 | 五次原速首显 ms | 五次首屏文字 | 迟到超过 20 ms 的输入帧 |',
           '| --- | --- | --- | ---: |']
    for p in profiles:
        rows=list(map(json.loads,(results/f'race13-{p}.jsonl').read_text().splitlines()))
        assert len(rows)==5 and all(r['profile']==p and r['id']==1898 for r in rows)
        times=[round(first(r)['t']-vad) for r in rows]
        messages={first(r)['text'] for r in rows}
        assert len(messages)==1
        table.append('| '+' | '.join([p,'、'.join(map(str,times)),messages.pop(),str(sum(r['framesLate'] for r in rows))])+' |')
    queue=json.loads((results/'queue-events.json').read_text())
    if '--replay' in sys.argv:
        assert queue==json.loads(subprocess.check_output(['node','queue-replay.cjs'],cwd=root))
    assert len(queue)==10
    for i,event in enumerate(queue):
        assert event['tag']==('pilot12' if i<5 else 'pilot13') and event['trial']==1+i%5
        wait,=[x for x in event['actions'] if x[0]=='waiting']
        assert wait[2]=='彼ウェールスは基本的に' and wait[1]<=2150
        assert event['captions']==([] if i<5 else [[wait[1],'威尔斯']])
        if i>=5: assert event['actions']==queue[i-5]['actions']
    table+=['','在固定识别顺序的调度模拟中，起音后 2150 ms 内，旧版输出“威尔斯”0/5 次，新版 5/5 次。两版在核对结束时都排着更长的「彼ウェールスは基本的に」。']
    replace(root/'ALTERNATIVES.md','race','\n'.join(table),'--write' in sys.argv)
    print('Verified actual first frames for 10 playbacks and 5 paired queue traces')

if __name__=='__main__':report()
