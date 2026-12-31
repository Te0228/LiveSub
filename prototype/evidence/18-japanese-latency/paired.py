"""Matched first-draw and non-retracting-prefix diagnostics, separate from the v7 metric."""
from statistics import median
import json
import re
from score import previous, results, metrics


def file(tag, profile, ext='jsonl'):
    base = previous / 'results' if tag == 'serial' else results
    return base / f"{tag}{'-' + profile if profile else ''}.{ext}"


def stable_start(row):
    """First source segment only. Count a two-Han lead that survives all revisions
    of page zero and is identical at the start of the final translation.
    Include any leading numbers or punctuation. Whitespace is ignored.
    """
    final = next((event for event in row['events'] if event['isFinal']), None)
    if not final:
        return None
    match = re.match(r'^(?:[^一-鿿]*[一-鿿]){2}', metrics.clean(final['translated']))
    if not match:
        return None
    page = f"{final['segment']}/0"
    start = None
    for frame in reversed(row['trace']['frames']):
        if frame['page'] != page:
            if start is not None:
                break
            continue
        if not metrics.clean(frame['text']).startswith(match[0]):
            break
        start = frame['t']
    return None if start is None else round(start - metrics.onsets[row['id']]['vad'])


def measures(report, tag):
    rows = [json.loads(line) for line in file(tag, report['profile']).read_text().splitlines()]
    assert [r['id'] for r in rows] == [r['id'] for r in report['details']]
    firsts = [r['firstDrawMs'] for r in report['details']]
    topics = [r['anchorMs'][0] for r in report['details']]
    return dict(draw=firsts, topic=topics, stable=[stable_start(r) for r in rows])


def comparison(before, after):
    matched = [(x,y) for x,y in zip(before,after,strict=True) if x is not None and y is not None]
    def one(values):
        observed = [x for x in values if x is not None]
        return {**metrics.quantiles(values), 'median': median(observed) if observed else None,
                'within1s': sum(x<=1000 for x in observed), 'values':values}
    return dict(before=one(before), after=one(after), matched=len(matched),
                faster=sum(y<x for x,y in matched), slower=sum(y>x for x,y in matched))


def compare(data, old, new):
    out = []
    for before,after in zip(data[old], data[new], strict=True):
        assert before['profile'] == after['profile']
        assert [d['id'] for d in before['details']] == [d['id'] for d in after['details']]
        a,b = measures(before,old), measures(after,new)
        out.append(dict(profile=after['profile'], **{key:comparison(a[key],b[key]) for key in a}))
    return out
