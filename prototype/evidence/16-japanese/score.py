"""Score completed Japanese replays without excluding untranslated segments."""
import json
import math
import sys
import unicodedata
from pathlib import Path

import jiwer
from sacrebleu.metrics import BLEU, CHRF

root = Path(__file__).resolve().parent
sys.path.insert(0, str(root.parent / '13-ready'))
from onset import estimate_onset_ms, read_samples

corpus = root / 'work/corpus'


def export_references():
    for line in (corpus / 'manifest.jsonl').read_text().splitlines():
        row = json.loads(line)
        samples = read_samples(corpus / row.pop('audio'))
        row.update(durationMs=len(samples) / 16, onsetMs=estimate_onset_ms(samples))
        print(json.dumps(row, ensure_ascii=False))


def load_references():
    path = root / 'results/references.jsonl'
    items = [json.loads(line) for line in path.read_text().splitlines()]
    assert len(items) == len({item['id'] for item in items}) == 320
    return {item['id']: item for item in items}


def normalize(text):
    plain = unicodedata.normalize('NFKC', text).lower()
    return ''.join(c for c in plain if unicodedata.category(c)[0] in 'LN')


def latency(values):
    items = sorted(v for v in values if v is not None)
    result = {'n': len(items)}
    if items:
        for percentile in (50, 95):
            result[f'p{percentile}'] = items[math.ceil(len(items) * percentile / 100) - 1]
    return result


def score(path):
    rows = [json.loads(line) for line in path.read_text().splitlines()]
    assert len({row['id'] for row in rows}) == len(rows) > 0
    assert len({row['profile'] for row in rows}) == 1
    details = []
    pairs = []
    traced = all(row.get("trace") for row in rows)
    assert traced or all(not row.get("trace") for row in rows)
    for row in rows:
        ref = refs[row['id']]
        assert row['durationMs'] == ref['durationMs']
        onset = ref['onsetMs']
        events = row['events']
        finals = [e for e in events if e['isFinal']]
        assert len(set(e['segment'] for e in finals)) == len(finals)
        ja = ''.join(e['original'] for e in finals)
        zh = ''.join(e['translated'] for e in finals)
        pairs.append((normalize(ref['ja']), normalize(ja), ref['zh'], zh))
        first = next((e['ms'] for e in events if e['translated']), None)
        details.append(dict(id=row['id'], onsetMs=onset, firstMs=first,
                            firstAfterOnsetMs=first-onset if first is not None else None,
                            finalSegments=len(finals), fallback=sum(not e['translated'] for e in finals),
                            empty=not zh, maxFeedLateMs=row['maxLateMs']))
        if traced:
            # Ignore source-only fallback even when the original contains kanji.
            def translated_frame(f):
                if not f["page"] or sum("一" <= ch <= "鿿" for ch in f["text"]) < 2:
                    return False
                segment = int(f["page"].split("/")[0])
                return any(e["segment"] == segment and e["ms"] <= f["t"] + 1 and
                           f["text"] in e["translated"] for e in events)

            draw = next((f["t"] for f in row["trace"]["frames"] if translated_frame(f)), None)
            details[-1]["firstDrawAfterOnsetMs"] = None if draw is None else round(draw - onset)
    ja, asr, zh, mt = map(list, zip(*pairs))
    # Character edits are computed independently for each utterance.
    match = jiwer.process_characters(ja, asr)
    return dict(profile=rows[0]['profile'], n=len(rows),
                firstChineseFromEstimatedOnsetMs=latency(x['firstAfterOnsetMs'] for x in details),
                firstChineseFromFileStartMs=latency(x['firstMs'] for x in details),
                cerPercent=round(100 * match.cer, 2),
                chrFpp=round(CHRF(word_order=2).corpus_score(mt, [zh]).score, 2),
                bleuZh=round(BLEU(tokenize='zh').corpus_score(mt, [zh]).score, 2),
                finalSegments=sum(x['finalSegments'] for x in details),
                fellBackToSource=sum(x['fallback'] for x in details),
                emptyRecordings=sum(x['empty'] for x in details),
                worstFeedLatenessMs=max(x['maxFeedLateMs'] for x in details),
                **({"firstDrawFromEstimatedOnsetMs": latency(
                    x['firstDrawAfterOnsetMs'] for x in details)} if traced else {}),
                details=details)


def whole_file(path):
    rows = [json.loads(line) for line in path.read_text().splitlines()]
    assert len(rows) == 320 and [r['id'] for r in rows] == list(refs)
    actual = [normalize(row['text']) for row in rows]
    expected = [normalize(refs[row['id']]['ja']) for row in rows]
    match = jiwer.process_characters(expected, actual)
    return dict(n=len(rows), empty=actual.count(''), referenceCharacters=sum(map(len, expected)),
                deletions=match.deletions, insertions=match.insertions, substitutions=match.substitutions,
                cerPercent=round(match.cer * 100, 2))


if __name__ == '__main__':
    if sys.argv[1:2] == ['--references']:
        export_references()
        sys.exit(0)
    refs = load_references()
    if sys.argv[1:2] == ['--selection']:
        trials = json.loads(Path(sys.argv[2]).read_text())
        assert [item['id'] for item in trials] == list(refs)[:25]
        expected = [normalize(refs[item['id']]['ja']) for item in trials]
        for model in ('online', 'reazon', 'sense'):
            cer = jiwer.cer(expected, [normalize(item[model]) for item in trials])
            print(model, f'{100*cer:.2f}%')
        sys.exit(0)
    if sys.argv[1:2] == ['--whole']:
        print(json.dumps(whole_file(Path(sys.argv[2])), indent=2))
        sys.exit(0)
    if len(sys.argv) < 2:
        raise SystemExit('Pass replay JSONL file(s) in the same recording order')
    reports = [score(Path(arg)) for arg in sys.argv[1:]]
    ids = [[x['id'] for x in report['details']] for report in reports]
    assert all(group == ids[0] for group in ids)
    print(json.dumps(reports, ensure_ascii=False, indent=2))
