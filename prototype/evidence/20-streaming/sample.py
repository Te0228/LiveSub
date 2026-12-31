"""Continue the frozen FLEURS ordering. Never choose a recording by its latency."""
import hashlib, json, sys, tarfile
from pathlib import Path
old = Path('../19-japanese-first')
sys.path.insert(0, str(old.resolve()))
from unheard import selection, corpus

def select():
    first = selection(True)
    split = json.loads((old/'split.json').read_text())
    seen = set().union(*split.values(), [r['id'] for r in json.loads(Path('../16-japanese/results/selection.json').read_text())])
    known = {r['id'] for r in map(json.loads, Path('../16-japanese/results/references.jsonl').read_text().splitlines())}
    wavs = {}
    for line in (old/'results/ja-recordings.tsv').read_text().splitlines():
        key, name, samples = line.split('\t')
        k = int(key)
        if k in known - seen:
            wavs.setdefault(k, []).append(dict(id=k, audio='audio/'+name, durationMs=int(samples)/16))
    keys = sorted([k for k, v in wavs.items() if len(v) >= 2],
        key=lambda k:hashlib.sha256(f'livesub-ja-v9-new-recording:{k}'.encode()).digest())
    rows = [wavs[k][1] for k in keys]
    assert rows[:32] == first and rows[32:64] == json.loads((old/'next.json').read_text())
    return rows[64:96]

if __name__ == '__main__':
    rows = select()
    assert len(set(r['id'] for r in rows)) == 32
    folder = Path('work/blind')
    (folder/'audio').mkdir(parents=True, exist_ok=True)
    names = {'test/'+Path(r['audio']).name:r for r in rows}
    with tarfile.open(corpus.source('ja_jp-test.tar.gz',None),'r|gz') as files:
        for item in files:
            if not item.isfile() or item.name not in names: continue
            r = names.pop(item.name)
            data = files.extractfile(item).read()
            corpus.verify_wav(data,int(r['durationMs']*16))
            (folder/r['audio']).write_bytes(data)
            r['sha256'] = hashlib.sha256(data).hexdigest()
    assert not names
    path = Path('results/blind-wav.json')
    if not path.exists(): path.write_text(json.dumps(rows, indent=2)+'\n')
    assert json.loads(path.read_text()) == rows
    (folder/'manifest.jsonl').write_text(''.join(json.dumps(x)+'\n' for x in rows))
    print('Verified 32 IDs, WAV headers, sample lengths and SHA-256.')
