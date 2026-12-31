"""Recompute Japanese UI and translation metrics, with both onset clocks."""
import json
import math
from pathlib import Path
import subprocess
import sys
import unicodedata as ud

root = Path(__file__).resolve().parent
results = root / 'results'
previous = root.parent / '16-japanese'
onsets = {row['id']: row for row in json.loads((results/'onset.json').read_text())}
groups = [json.loads((root/name).read_text()) for name in ('anchors.json','validation-anchors.json','acceptance-anchors.json','audit-anchors.json')]
anchors = {key: words for group in groups for key, words in group.items()}


def quantiles(items):
    xs = sorted(t for t in items if t is not None)
    return dict(n=len(xs), **{f'p{p}': xs[math.ceil(p/100*len(xs))-1] if xs else None for p in (50,95)})


def clean(text):
    return ''.join(ud.normalize('NFKC', text).split())


def display(row):
    onset = onsets[row['id']]['vad']
    hits = [None] * len(anchors[str(row['id'])])
    frames = row['trace']['frames']
    first = source = None
    updates = []
    for frame, following in zip(frames, frames[1:]):
        if not frame['page']:
            continue
        text = frame['text']
        seg = int(frame['page'].split('/')[0])
        rendered = [e for e in row['events'] if e['segment']==seg and e['ms']<=frame['t']+1 and
                    text in e['translated'] and e['translated']]
        if not rendered:  # source-only fallback
            continue
        if first is None and sum('一' <= c <= '鿿' for c in text) >= 2:
            first = round(frame['t']-onset)
            source = rendered[-1]
        # Do not restart the clock on a geometry change or a blank frame.
        # A stale draft can even disappear before the translation advances.
        if not updates or updates[-1][1] != text:
            updates.append((frame['t'], text))
        if following['t'] - frame['t'] < 100:
            continue
        for i, terms in enumerate(anchors[str(row['id'])]):
            if hits[i] is None and any(term in clean(text) for term in terms):
                hits[i] = round(frame['t']-onset)
    gaps = [round(b[0] - a[0]) for a, b in zip(updates, updates[1:])]
    calls = [s for s in row['stages'] if s['stage'] not in ('partial','final')]
    first_read = next((s['at']-onset for s in row['stages'] if s['stage'] in ('partial','final')
                       and len(s['text']) >= 2), None)
    return dict(id=row['id'], firstReadMs=first_read, firstDrawMs=first,
                firstTranslation=source['translated'] if source else None,
                dispatchToDrawMs=first+onset-source['ms'] if source else None,
                anchorMs=hits, longestUpdateGapMs=max(gaps, default=None), requests=len(calls))


def measure(files):
    quality = json.loads(subprocess.check_output([sys.executable, '-B', previous/'score.py', *files]))
    reading = json.loads(subprocess.check_output(['node',previous/'reading.mjs',*files]))
    visibility = json.loads(subprocess.check_output(['node',root/'visibility.mjs',*files]))
    output = []
    for path,q,r,v in zip(files,quality,reading,visibility,strict=True):
        rows = [json.loads(line) for line in path.read_text().splitlines()]
        assert [str(x['id']) for x in rows] in [list(group) for group in groups]
        assert q['profile'] == r['profile']
        assert all(row['stages'] and row['trace']['stopMs'] >= row['durationMs'] for row in rows)
        assert all(onsets[item['id']]['rms'] == item['onsetMs'] for item in q['details'])
        details = list(map(display, rows))
        for d,source in zip(details,q['details']):
            vad = onsets[d['id']]['vad']
            expected = source['firstDrawAfterOnsetMs']
            assert d['firstDrawMs'] == (expected+source['onsetMs']-vad if expected is not None else None)
        output.append(dict(profile=q['profile'], firstVADms=quantiles(d['firstDrawMs'] for d in details),
            firstRMSms=q['firstDrawFromEstimatedOnsetMs'], firstTopicMs=quantiles(d['anchorMs'][0] for d in details),
            gapMs=quantiles(d['longestUpdateGapMs'] for d in details),
            finalPages=v,
            topicHits=sum(t is not None for d in details for t in d['anchorMs']),
            checks=sum(len(d['anchorMs']) for d in details),
            translationRequests=sum(d['requests'] for d in details), pages=r['pages'],
            shortPages=r['shortPages'], shortPct=r['shortPagePercent'], erasedPer100=r['erasedPer100'],
            shifts=r['prefixShifts'], cer=q['cerPercent'], chrFpp=q['chrFpp'], bleu=q['bleuZh'],
            sourceOnly=q['fellBackToSource'], finalSegments=q['finalSegments'],
            empty=q['emptyRecordings'], worstFeedMs=r['worstFeedMs'], lateFrames=r['framesLate'],
            details=details))
    return output


if __name__ == '__main__':
    if len(sys.argv)<2:
        raise SystemExit('Pass one or more paths to JSONL traces')
    print(json.dumps(measure(list(map(Path,sys.argv[1:]))),indent=2,ensure_ascii=False))
