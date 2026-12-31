"""Use the exact seventh-round scoring rules on each pair of recordings."""
import importlib.util
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parent
results = root / 'results'
previous = root.parent / '17-japanese-speed'
spec = importlib.util.spec_from_file_location('seventh', previous / 'measure.py')
metrics = importlib.util.module_from_spec(spec)
spec.loader.exec_module(metrics)
original = json.loads((previous / 'audit-anchors.json').read_text())
profiles = ['0.8B', '2B']


def extend():
    extra = json.loads((root / 'fresh-anchors.json').read_text())
    starts = json.loads((results / 'fresh-onset.json').read_text())
    assert len(extra) == 8 and [str(s['id']) for s in starts] == list(extra)
    assert all(s['vad'] is not None for s in starts) and not extra.keys() & metrics.anchors.keys()
    metrics.groups.append(extra)
    metrics.anchors.update(extra)
    metrics.onsets.update({s['id']: s for s in starts})


def evaluate(tag):
    if tag.startswith('fresh') and len(metrics.groups) == 4:
        extend()
    source = previous / 'results' if tag == 'serial' else results
    inputs = [source / f'{tag}-{p}.jsonl' for p in profiles]
    reports = metrics.measure(inputs)
    for r, p in zip(reports, profiles, strict=True):
        assert r['profile'] == p
        assert [str(d['id']) for d in r['details']] == list(metrics.groups[-1] if tag.startswith('fresh') else original)
    return reports


if __name__ == '__main__':
    for tag in sys.argv[1:]:
        pair = evaluate(tag)
        if tag == 'serial':
            assert pair == json.loads((previous / 'results/serial.json').read_text())
        else:
            path = results / f'{tag}.json'
            if path.exists():
                assert json.loads(path.read_text()) == pair
            else:
                path.write_text(json.dumps(pair, ensure_ascii=False, indent=2) + '\n')
        for r in pair:
            print(tag, r['profile'], r['firstVADms'], 'topic', r['firstTopicMs'], r['topicHits'],
                  'quality', r['chrFpp'], r['bleu'], r['cer'], 'short', r['shortPct'],
                  'erase', r['erasedPer100'], 'final', r['finalPages'], 'gaps', r['gapMs'])
