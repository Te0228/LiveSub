"""Recompute saved reports and README tables without running the models."""
import json
import sys
import re
import unicodedata

from measure import root, results, groups, measure, onsets

labels = {
    'serial-base': '新样本串行 · 基线', 'serial': '新样本串行 · 7',
    'audit-base': '新样本并行 · 基线', 'audit': '新样本并行 · 7',
    'acceptance-base': '复测 · 基线', 'acceptance': '复测 · 6', 'acceptance07': '复测 · 7',
    'validation-base': '回归 · 基线', 'validation': '回归 · 4',
    'validation05': '回归 · 5', 'validation06': '回归 · 6',
    'base': '开发 · 基线', **{f'speed{i:02}': f'开发 · {i}' for i in range(1, 7)}
}
profiles = ['0.8B', '2B']


def verify(label):
    files = [results / f'{label}-{profile}.jsonl' for profile in profiles]
    reports = measure(files)
    if reports != json.loads((results / f'{label}.json').read_text()):
        raise ValueError(f'Report differs from recorded events: {label}')
    if [r['profile'] for r in reports] != profiles:
        raise ValueError(f'Unexpected models: {label}')
    group = next((k for k in ('audit', 'acceptance', 'validation') if label.startswith(k)), 'development')
    if label.startswith('serial'):
        group = 'audit'
    expected = list(groups[['development', 'validation', 'acceptance', 'audit'].index(group)])
    for r in reports:
        if [str(d['id']) for d in r['details']] != expected:
            raise ValueError(f'Wrong recording set: {label}')
    return reports


def timing(q):
    return f"{q['p50']} / {q['p95']}" if q['n'] else '—'


def all_timings(q):
    return timing(q) + (f" ({q['n']}/8)" if q['n'] != 8 else '')


def short(r, speed):
    return f"{r['shortPct'][speed]}% ({r['shortPages'][speed]}/{r['pages']})"


def render(data):
    speed = ['| 组别 · 轮次 | 模型 | 首显 VAD | 首显 RMS | 首主题词 VAD（命中数） | 词组命中 | 最长更新间隔 |',
             '| --- | --- | ---: | ---: | ---: | ---: | ---: |']
    reading = ['| 组别 · 轮次 | 模型 | 5 字/秒 | 7 字/秒 | 9 字/秒 | 每百字回删 | 跳动 | 定稿页可读 / 可见 / 总数 |',
               '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |']
    quality = ['| 组别 · 轮次 | 模型 | 日语 CER | chrF++ / BLEU-zh | 回退段 | 无中文定稿录音 | 翻译调用 | 迟到帧数 / 最晚 ms |',
               '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |']
    summary = ['| Qwen3.5 | 版本 | 浮窗首显 P50 / P95 | 主题词 P50 / P95 | 7 字/秒预计读不完 | 可读定稿页 / 总页 | 每百字回删 | chrF++ / BLEU-zh |',
               '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |']
    for label, records in data.items():
        for r in records:
            prefix = f"| [{labels[label]}](results/{label}.json) | {r['profile']} |"
            topic = f"{timing(r['firstTopicMs'])} ({r['firstTopicMs']['n']}/8)"
            mt = f"{r['chrFpp']:.2f} / {r['bleu']:.2f}"
            speed.append(f"{prefix} {all_timings(r['firstVADms'])} | {all_timings(r['firstRMSms'])} | {topic} | "
                         f"{r['topicHits']}/{r['checks']} | {all_timings(r['gapMs'])} |")
            v = r['finalPages']
            reading.append(f"{prefix} {short(r,'5')} | {short(r,'7')} | {short(r,'9')} | "
                           f"{r['erasedPer100']:.2f} | {r['shifts']} | {v['readable']} / {v['visible']} / {v['total']} |")
            quality.append(f"{prefix} {r['cer']:.2f}% | {mt} | {r['sourceOnly']}/{r['finalSegments']} | "
                           f"{r['empty']}/8 | {r['translationRequests']} | {r['lateFrames']} / {r['worstFeedMs']} |")
            if label in ('serial-base', 'serial'):
                version = '基线' if label == 'serial-base' else '第七轮'
                summary.append(f"| {r['profile']} | {version} | {all_timings(r['firstVADms'])} | {topic} | "
                               f"{short(r,'7')} | {v['readable']}/{v['total']} | {r['erasedPer100']:.2f} | {mt} |")
    tables = {'speed': speed, 'reading': reading, 'quality': quality, 'summary': summary}
    if 'serial' in data and 'serial-base' in data:
        tables['paired'] = compare(data['serial-base'], data['serial'])
    return tables


def compare(base, current):
    out = ['| 模型 | 首显更早 | 共同命中时主题词更早 | 一秒内首显 | 一秒内主题词 |',
           '| --- | ---: | ---: | ---: | ---: |']
    for before, after in zip(base, current, strict=True):
        pairs = list(zip(before['details'], after['details'], strict=True))
        assert all(a['id'] == b['id'] for a,b in pairs)
        def tally(metric):
            values = [(metric(a), metric(b)) for a,b in pairs]
            matched = [(x,y) for x,y in values if x is not None and y is not None]
            earlier = sum(y < x for x,y in matched)
            old = sum(x is not None and x <= 1000 for x,y in values)
            new = sum(y is not None and y <= 1000 for x,y in values)
            return f'{earlier}/{len(matched)}', f'{old}/8 → {new}/8'
        draw, quick = tally(lambda d: d['firstDrawMs'])
        topic, early = tally(lambda d: d['anchorMs'][0])
        out.append(f"| {after['profile']} | {draw} | {topic} | {quick} | {early} |")
    return out



def verify_percentages():
    def records(path):
        return [json.loads(line) for line in path.read_text().splitlines()]

    def units(text):
        return re.findall(r'[0-9]+%', unicodedata.normalize('NFKC', text))

    raw = records(root.parent / '16-japanese/results/whole.jsonl')
    refs = records(root.parent / '16-japanese/results/references.jsonl')
    probes = records(results / 'percentages.jsonl')
    total = before = after = false_positive = 0
    for original, ref, row in zip(raw, refs, probes, strict=True):
        assert original['id'] == ref['id'] == row['id']
        assert original['text'] == row['text']
        new = row.get('corrected', row['text'])
        if new != row['text']:
            assert len(row['extra']) == 2
            assert len(new) == len(row['text']) + 1
            assert new.replace('%', '') == row['text'].replace('%', '')
        expected = units(ref['ja'])
        if expected:
            total += 1
            before += units(row['text']) == expected
            after += units(new) == expected
        else:
            false_positive += bool(units(new)) and not units(row['text'])
    assert (len(probes), total, before, after, false_positive) == (320, 3, 0, 2, 0)
    print(f'Percentages: {before}/{total} to {after}/{total}, {false_positive} new false positives')


if __name__ == '__main__':
    verify_percentages()
    if len(onsets) != 32 or list(map(str, onsets)) != [key for group in groups for key in group]:
        raise ValueError('Groups must be distinct and match the two onset clocks')
    data = {label: verify(label) for label in labels}
    tables = render(data)
    for name, rows in tables.items():
        path = (root.parents[2] if name == 'summary' else root) / 'README.md'
        if any(row.count('|') != rows[0].count('|') for row in rows):
            raise ValueError(f'Wrong table width: {name}')
        before, end = f'<!-- ja-{name}:begin -->', f'<!-- ja-{name}:end -->'
        start, tail = path.read_text().split(before)
        body, rest = tail.split(end)
        expected = '\n\n' + '\n'.join(rows) + '\n\n'
        if sys.argv[1:] == ['--write']:
            path.write_text(start + before + expected + end + rest)
        elif expected != body:
            raise ValueError(f'{path} {name} differs from recorded metrics')
    print('Verified',len(data),'runs,',sum(len(r['details']) for pair in data.values() for r in pair),
          'replays and',len(tables),'tables')
