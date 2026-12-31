"""Feed *only arrived* PCM to MLX Audio. Frame times are source progress, never wall latency."""
from pathlib import Path
import hashlib
import json
import sys
import time

import mlx.core as mx
from mlx_audio.stt.utils import load
from scipy.io.wavfile import read

root = Path('../19-japanese-first')
manifest = json.loads((root / 'results/next-wav.json').read_text())
assert len(manifest) == len(set(x['id'] for x in manifest)) == 32


def audio(row):
    path = root / 'work/next' / row['audio']
    assert hashlib.sha256(path.read_bytes()).hexdigest() == row['sha256']
    rate, data = read(path)
    assert rate == 16000 and data.ndim == 1 and str(data.dtype) == 'float32'
    return data


def run(model, pcm, delay):
    start = time.perf_counter()
    stream = model.create_streaming_session(transcription_delay_ms=delay, temperature=0)
    chunks = []
    for i in range(0, len(pcm), 1280):
        stream.feed(pcm[i:i+1280])
        delta = ''.join(stream.step(max_decode_tokens=4))
        if delta:
            chunks.append([min(len(pcm), i+1280) / 16, delta])
    stream.close()
    for _ in range(512):
        if stream.done:
            break
        delta = ''.join(stream.step(max_decode_tokens=4))
        if delta:
            chunks.append([len(pcm) / 16, delta])
    assert stream.done
    mx.synchronize()
    return dict(costMs=round(1000*(time.perf_counter()-start), 2), chunks=chunks)


if __name__ == '__main__':
    model = load(str(Path('work/vox').resolve()))
    for delay in map(int, sys.argv[1:]):
        assert delay in (160, 240, 480, 960)
        run(model, audio(manifest[0])[:80000], delay)
        path = Path(f'results/vox-{delay}.jsonl')
        with path.open('x') as out:
            for row in manifest[:4]:
                result = run(model, audio(row), delay)
                print(json.dumps(dict(id=row['id'], **result), ensure_ascii=False), file=out, flush=True)
                print(delay, row['id'], result['costMs'], ''.join(t for _, t in result['chunks'])[:20], flush=True)
