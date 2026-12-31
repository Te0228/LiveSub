"""Build a local, standalone review player from actual DOM states and FLEURS audio."""
import base64
import io
import json
from pathlib import Path
import sys
import wave

import numpy as np

from measure import onsets, previous, results, root

sys.path.insert(0, str(root.parent / '13-ready'))
from onset import read_samples

corpus = previous / 'work/corpus'
groups = [('新样本', 'serial-base', 'serial'),
          ('复测', 'acceptance-base', 'acceptance07'),
          ('回归', 'validation-base', 'validation06'),
          ('开发', 'base', 'speed06')]


def audio_file(samples, stop_ms):
    # Only the review copy is level adjusted. Pad with silence so captions
    # after the end of the source recording can still be reviewed.
    pcm = np.zeros(max(len(samples), int(np.ceil(stop_ms * 16))), dtype='<i2')
    pcm[:len(samples)] = np.round(samples * (22000 / max(1e-6, np.max(np.abs(samples)))))
    buf = io.BytesIO()
    with wave.open(buf, 'wb') as stream:
        stream.setparams((1, 2, 16000, len(pcm), 'NONE', ''))
        stream.writeframes(pcm.tobytes())
    peaks = [int(np.max(np.abs(chunk))) for chunk in np.array_split(pcm, 420)]
    return base64.b64encode(buf.getvalue()).decode('ascii'), peaks


def recordings(group, before, after):
    manifest = {row['id']: row for row in map(json.loads, (corpus / 'manifest.jsonl').read_text().splitlines())}
    clips = {}
    for version, name in enumerate((before, after)):
        stats = json.loads((results / f'{name}.json').read_text())
        for report in stats:
            profile = report['profile']
            filename = results / f'{name}-{profile}.jsonl'
            rows = list(map(json.loads, filename.read_text().splitlines()))
            for row, detail in zip(rows, report['details'], strict=True):
                key = row['id']
                assert key == detail['id']
                clip = clips.setdefault(key, dict(id=key, group=group, onset=onsets[key]['vad'],
                    version='第七轮' if after in ('serial', 'acceptance07') else '第六轮',
                    ja=manifest[key]['ja'], zh=manifest[key]['zh'], stop=0, tracks={}))
                clip['stop'] = max(clip['stop'], row['trace']['stopMs'])
                frames = [[f['t'], f['text']] for f in row['trace']['frames']]
                track = dict(frames=frames, first=detail['firstDrawMs'], topic=detail['anchorMs'][0])
                pair = clip['tracks'].setdefault(profile, [])
                assert len(pair) == version
                pair.append(track)
    assert len(clips) == 8
    for key, clip in clips.items():
        assert all(len(clip['tracks'][k]) == 2 for k in ('0.8B', '2B'))
        samples = read_samples(corpus / manifest[key]['audio'])
        clip['audio'], clip['peaks'] = audio_file(samples, clip['stop'] + 150)
        yield clip


if __name__ == '__main__':
    selected = groups[2:] if sys.argv[1:] == ['--development'] else groups
    clips = [clip for group in selected for clip in recordings(*group)]
    data = json.dumps(clips, ensure_ascii=False, separators=(',', ':')).replace('<', r'\u003c')
    output = root / 'work' / ('review-dev.html' if len(selected) == 2 else '日语字幕对照.html')
    output.parent.mkdir(exist_ok=True)
    template = (root / 'review.html').read_text()
    assert template.count('/* RECORDINGS */') == 1
    output.write_text(template.replace('/* RECORDINGS */', data[1:-1]))
    print(output, len(clips), 'recordings', output.stat().st_size, 'bytes')
