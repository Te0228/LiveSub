"""Regenerate every displayed value from the paired, unmodified UI traces."""
import hashlib
import json
import sys
from score import evaluate, root, results, profiles
from paired import compare, file
import holdout

labels = {'serial':'复测 · 旧版', 'round01':'复测 · 1', 'round02':'复测 · 2', 'round03':'复测 · 3',
          'fresh-base':'追加 · 旧版', 'fresh-final':'追加 · 首测 2', 'fresh-03':'追加 · 3', 'fresh-04':'追加 · 核对星期'}
pairs = {'复测': ('serial', 'round03'), '追加':('fresh-base', 'fresh-04')}


def verify():
    for name, sha in [
        ('fresh-anchors.json','7edd7d1b645edf48289c8977aa9c0b0fb41b28a56055901c434135ace56da78b'),
        ('results/fresh-onset.json','88b49a857a70e529e18bf2c5e7037b7d06d8a27a29f9e50e8e632cf5581cc14a')
    ]:
        assert hashlib.sha256((root/name).read_bytes()).hexdigest() == sha, name
    data = {}
    for tag in labels:
        reports = evaluate(tag)
        assert reports == json.loads(file(tag,None,'json').read_text()), tag
        assert [r['profile'] for r in reports] == profiles
        assert all(r['checks']==24 and len(r['details'])==8 for r in reports)
        data[tag] = reports
    assert [r['firstVADms']['p50'] for r in data['serial']] == [1278,1299]
    return data


def times(d):
    return f"{d['p50']} / {d['p95']}" if d['n'] else '—'


def present(t):
    return '—' if t is None else str(t)


def table(header):
    cells = header.split('|')
    return ['| ' + ' | '.join(cells) + ' |', '| --- |' + ' ---: |'*(len(cells)-1)]


def tables(data, matched):
    speed = table('样本与版本|模型|首显 P50 / P95|首显 RMS|主题词 P50 / P95（命中）|词组命中|最长更新间隔')
    quality = table('样本与版本|模型|日语 CER|chrF++ / BLEU-zh|回退段|无译文定稿|翻译请求|喂帧迟到数 / 最大 ms')
    read = table('样本与版本|模型|5 字/秒|7 字/秒|9 字/秒|每百字回删|跳动|定稿可读 / 可见 / 总页')
    paired = table('样本|模型|首显更快|一秒内首显|主题更快|一秒内主题|保留开头 P50（命中）|首显常规中位数')
    summary = table('样本|Qwen3.5|首显 P50（降幅）|首显 P95|首主题词 P50（命中）|词组命中|7 字/秒读不完|同页跳动')
    detail = table('样本与 ID|模型|首显 ms|新版首屏文字|主题词 ms|保留开头 ms')
    for tag, rows in data.items():
        path = ('../17-japanese-speed/' if tag=='serial' else '') + 'results/' + tag + '.json'
        for r in rows:
            start = f"| [{labels[tag]}]({path}) | {r['profile']} |"
            def quant(name):
                q = r[name]
                return times(q) + (f" ({q['n']}/8)" if q['n']<8 or name=='firstTopicMs' else '')
            speed.append(f"{start} {quant('firstVADms')} | {quant('firstRMSms')} | {quant('firstTopicMs')} | "
                         f"{r['topicHits']}/24 | {quant('gapMs')} |")
            quality.append(f"{start} {r['cer']}% | {r['chrFpp']:.2f} / {r['bleu']:.2f} | "
                           f"{r['sourceOnly']}/{r['finalSegments']} | {r['empty']}/8 | {r['translationRequests']} | "
                           f"{r['lateFrames']} / {r['worstFeedMs']} |")
            v = r['finalPages']
            shorts = ' | '.join(f"{r['shortPct'][s]}% ({r['shortPages'][s]}/{r['pages']})" for s in '579')
            read.append(f"{start} {shorts} | {r['erasedPer100']} | {r['shifts']} | "
                        f"{v['readable']} / {v['visible']} / {v['total']} |")
    for group,(base,current) in pairs.items():
        for old,new,pair in zip(data[base],data[current],matched[group],strict=True):
            a,b = old['firstVADms'],new['firstVADms']
            profile = new['profile']
            def arrow(key):
                return f"{old[key]} → {new[key]}"
            def topic(row):
                q = row['firstTopicMs']
                return f"{present(q['p50'])} ({q['n']}/8)"
            def field(key, item, suffix=''):
                return ' → '.join(present(pair[key][side][item])+suffix for side in ['before','after'])
            def faster(key):
                return f"{pair[key]['faster']}/{pair[key]['matched']}"
            def stable(side):
                s = pair['stable'][side]
                return f"{present(s['p50'])} ({s['n']}/8)"
            prefix = f'| {group} | {profile} |'
            change = 100*(1-b['p50']/a['p50'])
            summary.append(f"{prefix} {a['p50']} → {b['p50']} ({change:.1f}%) | {a['p95']} → {b['p95']} | "
                           f"{topic(old)} → {topic(new)} | {old['topicHits']}/24 → {new['topicHits']}/24 | "
                           f"{old['shortPct']['7']}% → {new['shortPct']['7']}% | {arrow('shifts')} |")
            paired.append(f"{prefix} {faster('draw')} | {field('draw','within1s','/8')} | {faster('topic')} | "
                          f"{field('topic','within1s','/8')} | {stable('before')} → {stable('after')} | "
                          f"{field('draw','median')} |")
            traces = list(map(json.loads, file(current,profile).read_text().splitlines()))
            for index,(d,row) in enumerate(zip(new['details'],traces,strict=True)):
                def values(key):
                    return ' → '.join(present(pair[key][side]['values'][index]) for side in ['before','after'])
                frame = next((f['text'] for f in row['trace']['frames'] if f['text'] and
                              d['firstTranslation'] and f['text'] in d['firstTranslation'] and
                              sum('一'<=c<='鿿' for c in f['text'])>=2),'—')
                detail.append(f"| {group} {d['id']} | {profile} | {values('draw')} | {frame} | "
                              f"{values('topic')} | {values('stable')} |")
    return dict(summary=summary,paired=paired,speed=speed,quality=quality,reading=read,detail=detail)


def main():
    data = verify()
    matched = {group:compare(data,*tags) for group,tags in pairs.items()}
    write = sys.argv[1:]==['--write']
    path = results/'paired.json'
    if write:
        path.write_text(json.dumps(matched, ensure_ascii=False, indent=2)+'\n')
    assert matched == json.loads(path.read_text())
    probe = holdout.evaluate()
    probe_path = results/'holdout.json'
    if write:
        probe_path.write_text(json.dumps(probe,ensure_ascii=False,indent=2)+'\n')
    assert json.loads(probe_path.read_text())==probe
    sections = dict(holdout=holdout.render(probe), **tables(data,matched))
    for name, rows in sections.items():
        assert all(row.count('|')==rows[0].count('|') for row in rows), name
        paths = [root/'README.md']
        if name in ('summary','holdout'):
            paths.append(root.parents[2]/'README.md')
        begin,end = f'<!-- ja18-{name}:begin -->',f'<!-- ja18-{name}:end -->'
        for path in paths:
            head, rest = path.read_text().split(begin)
            body, tail = rest.split(end)
            expected = '\n\n'+'\n'.join(rows)+'\n\n'
            if write:
                path.write_text(head+begin+expected+end+tail)
            else:
                assert expected==body, (path,name)
    print('Verified',len(data)*16,'full replays, 32 holdout probes, both model profiles, paired diagnostics and README tables.')


if __name__ == '__main__':
    main()
