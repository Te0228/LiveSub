"""Report visible words independently of generated strings. No labeling of unseen recordings."""
from followup_report import first,profiles,root,results,replace
import json,subprocess,sys
def load(name):
    return list(map(json.loads,(results/(name+'.jsonl')).read_text().splitlines()))
def replay():
    times={s['id']:s['vad'] for s in json.loads((results/'next-onset.json').read_text())}
    lines=['| 版本 | 模型 | 录音 | 至少 2 个汉字的首屏 | 首显 ms | 查找词 | 定稿含词 | 浮窗首次含词 ms | 含词时长 ms |',
           '| --- | --- | ---: | --- | ---: | --- | --- | ---: | ---: |']
    for tag in (11,12):
        for p in profiles:
            rows=load(f'names-whole{tag}-'+p)
            assert [r['id'] for r in rows]==[1898,2006]
            for r in rows:
                assert r['profile']==p and r['trace']['stopMs']>r['durationMs']
                n=r['id']
                word={1898:'撒谎',2006:'钙'}[n]
                frames=r['trace']['frames']
                assert frames[-1]['page'] is None
                visible=[(a['t'],b['t']-a['t']) for a,b in zip(frames,frames[1:]) if word in a['text']]
                hit=any(word in e['translated'] for e in r['events'] if e['isFinal'])
                a=first(r)
                fields=['pilot'+str(tag),p,n,a['text'],round(a['t']-times[n]),word,'是' if hit else '否',
                        round(visible[0][0]-times[n]) if visible else '未显示',round(sum(dt for t,dt in visible))]
                lines.append('| '+' | '.join(map(str,fields))+' |')
    return '\n'.join(lines)
def tail():
    raw=subprocess.check_output(['node','tail-score.mjs','tail-draft','tail-built'],cwd=root)
    table=['| 实验 | 分页 | “撒谎”可见 ms | 位置跳动 | 回删字数 | 最长页字数 | 预计读不完 | 累计欠读 ms |',
           '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |']
    for r in json.loads(raw):
        fields=['合并全部短句尾' if r['tag']=='tail-draft' else '正式构建',
                '原分页' if r['version']=='old' else '实验分页',r['shown'],r['shifts'],r['removed'],r['peak'],
                f"{r['short']}/{r['pages']}",r['gap']]
        table.append('| '+' | '.join(map(str,fields))+' |')
    return '\n'.join(table)
def names():
    onset={s['id']:s['vad'] for s in json.loads((results/'next-onset.json').read_text())}
    lines=['| 模型 | 两次译名相同 | 真实回放触发 | 录音 1898 的首屏 | 首显 ms |',
           '| --- | ---: | ---: | --- | ---: |']
    for p in profiles:
        template=[r for r in load('person') if r['p']==p]
        assert len(template)==12
        paired=sum(r['span'][0]==r['name'][0] for r in template)
        real=load('person11-'+p)
        assert [r['id'] for r in real]==[r['id'] for r in load('retry-'+p)]
        trigger=sum(any(x['stage']=='personContext' for x in r['stages']) for r in real)
        item=next(r for r in real if r['id']==1898)
        f=first(item)
        lines.append(f"| {p} | {paired}/12 | {trigger}/7 | {f['text']} | {round(f['t']-onset[1898])} |")
    return '\n'.join(lines)
def verify(write=False):
    for section,func in [('person',names),('tails',tail),('full',replay)]:
        replace(root/'ALTERNATIVES.md',section,func(),write)
if __name__=='__main__':
    verify('--write' in sys.argv)
    print('Verified names, timing, visible words and display-only comparison')
