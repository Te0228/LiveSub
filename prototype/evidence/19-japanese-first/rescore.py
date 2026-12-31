"""Build paired ASR inputs. Compare raw PCM prefixes, never supply prompt/reference text."""
from pathlib import Path
import hashlib,json,math,struct,sys,time
root=Path(__file__).resolve().parent
results=root/'results'

MODEL = Path.home() / (
    '.cache/huggingface/hub/models--mlx-community--whisper-large-v3-turbo/'
    'snapshots/a4aaeec0636e6fef84abdcbe3544cb2bf7e9f6fb'
)


def wav_samples(path):
    import numpy as np

    raw = path.read_bytes()
    if raw[:4] != b'RIFF' or raw[8:12] != b'WAVE':
        raise ValueError(f'{path}: expected a RIFF WAVE')
    offset = 12
    valid_format = False
    while offset + 8 <= len(raw):
        tag, length = struct.unpack_from('<4sI', raw, offset)
        start = offset + 8
        if start + length > len(raw):
            raise ValueError(f'{path}: truncated WAVE chunk')
        if tag == b'fmt ':
            audio_format, channels, rate, _, _, bits = struct.unpack_from('<HHIIHH', raw, start)
            valid_format = (audio_format, channels, rate, bits) == (3, 1, 16_000, 32)
        if tag == b'data':
            if not valid_format or length % 4:
                raise ValueError(f'{path}: expected 16 kHz mono float32 data')
            return np.frombuffer(raw, dtype='<f4', count=length // 4, offset=start).copy()
        offset = start + length + length % 2
    raise ValueError(f'{path}: missing WAVE data chunk')


def inputs():
    for group,keep in [('next',None),('unheard',{1733,1746}),('test',{1850,1866,1726})]:
        folder=root/('work/'+group if group!='test' else '../16-japanese/work/corpus')
        manifest={row['id']:row for row in map(json.loads,(folder/'manifest.jsonl').read_text().splitlines())}
        for o in json.loads((results/f'{group}-onset.json').read_text()):
            key=o['id']
            if keep and key not in keep:continue
            f=folder/manifest[key]['audio']
            yield dict(id=key,group=group,file=str(f.relative_to(root)),vad=o['vad'],sha256=hashlib.sha256(f.read_bytes()).hexdigest())
def whisper(mode):
    import mlx.core as mx
    from mlx_whisper.load_models import load_model
    from mlx_whisper.audio import log_mel_spectrogram
    from mlx_whisper.decoding import decode
    assert (MODEL/'weights.safetensors').exists()
    model=load_model(str(MODEL),dtype=mx.float16)
    pos=model.encoder._positional_embedding
    def recognize(a,cap):
        start=time.perf_counter()
        # Slice the time embedding, retaining the original 20 ms spacing.
        assert len(a)<=cap*16 and cap%20==0 and cap<=30000
        model.encoder._positional_embedding=pos[:cap//20]
        try:
            mel=log_mel_spectrogram(a,n_mels=model.dims.n_mels,padding=cap*16-len(a))
            assert mel.shape[0]==cap//10
            r=decode(model,mel,language='ja',task='transcribe',temperature=0,without_timestamps=mode=="turbo",sample_len=40)
            mx.synchronize()
        finally:
            model.encoder._positional_embedding=pos
        def finite(value):
            return round(float(value),3) if math.isfinite(value) else None
        return [r.text,round((time.perf_counter()-start)*1000),finite(r.avg_logprob),finite(r.no_speech_prob)]
    rows=json.loads((results/'rescore-inputs.json').read_text())
    warm=set()
    for row in rows:
        f=root/row['file']
        assert hashlib.sha256(f.read_bytes()).hexdigest()==row['sha256']
        a=wav_samples(f)
        start=max(0,row['vad']-320)
        variants=[]
        for ms,cap in [(600,1600),(1200,2000),(2400,3200),(4800,5600)]:
            if mode=="padded":cap=6400
            end=row['vad']+ms
            if end*16>len(a):continue
            audio=a[start*16:end*16]
            if cap not in warm:
                print('warm',cap,recognize(audio,cap),file=sys.stderr,flush=True)
                warm.add(cap)
            variants.append([ms,*recognize(audio,cap)])
        print(json.dumps(dict(id=row['id'],windows=variants),ensure_ascii=False),flush=True)
if __name__=='__main__':
    if sys.argv[1]=='inputs':
        rows=list(inputs())
        assert len(set(r['id'] for r in rows))==len(rows)==37
        print(json.dumps(rows,indent=2))
    else:
        assert sys.argv[1] in ('turbo','timed','padded')
        whisper(sys.argv[1])
