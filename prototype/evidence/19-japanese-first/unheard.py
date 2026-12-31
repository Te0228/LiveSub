"""One further test on different ID *and* second recording only. Do not use prior audio."""
import sys,hashlib,re,json,tarfile
from pathlib import Path
from choose import root
sys.path.insert(0,str(root.parent/'16-japanese/corpus'))
import prepare as corpus

def selection(check_source=False):
    split=json.loads((root/'split.json').read_text())
    seen=set().union(*split.values(),[r['id'] for r in json.loads((root.parent/'16-japanese/results/selection.json').read_text())])
    # Reviewers can verify the choice offline. Extraction also checks the
    # compact index against the original TSV and the old recording list.
    path=root/'results/ja-recordings.tsv'
    assert hashlib.sha256(path.read_bytes()).hexdigest()=='545ff216072566bace01a0628e256997e4f9c5d4d23653620a3ac75fbdb4803e'
    ids={r['id'] for r in map(json.loads,(root.parent/'16-japanese/results/references.jsonl').read_text().splitlines())}
    if check_source:
        tsv=corpus.source('ja_jp-test.tsv',None)
        lines=[line.split('\t') for line in tsv.read_text().splitlines()]
        assert path.read_text()==''.join(f'{r[0]}\t{r[1]}\t{r[-2]}\n' for r in lines)
    known={}
    wavs={}
    for line in path.read_text().splitlines():
        raw,name,frames=line.split('\t')
        identifier=int(raw)
        if identifier not in ids:continue
        known.setdefault(identifier,'audio/'+name)
        if identifier in seen:continue
        assert re.fullmatch(r'\d+\.wav',name)
        wavs.setdefault(identifier,[]).append([name,int(frames)])
    assert set(known)==ids
    if check_source:
        assert known=={r['id']:r['audio'] for r in map(json.loads,(corpus.WORK/'manifest.jsonl').read_text().splitlines())}
    pool=sorted([k for k,v in wavs.items() if len(v)>=2],key=lambda i:hashlib.sha256(f'livesub-ja-v9-new-recording:{i}'.encode()).digest())
    out=[]
    for k in pool[:32]:
        name,n=wavs[k][1]
        assert known[k]=='audio/'+wavs[k][0][0] and 'audio/'+name not in known.values()
        out.append(dict(id=k,audio='audio/'+name,durationMs=n/16))
    assert len(out)==len(set(row['audio'] for row in out))==32
    return out

if __name__=='__main__':
    rows=selection(check_source='--extract' in sys.argv)
    path=root/'unheard.json'
    if not path.exists():path.write_text(json.dumps(rows,indent=2)+'\n')
    assert json.loads(path.read_text())==rows
    print(hashlib.sha256(path.read_bytes()).hexdigest(),len(rows),flush=True)
    if '--extract' in sys.argv:
        base=root/'work/unheard'
        (base/'audio').mkdir(exist_ok=True,parents=True)
        names={'test/'+Path(r['audio']).name:r for r in rows}
        archive=corpus.source('ja_jp-test.tar.gz',None)
        with tarfile.open(archive,'r|gz') as files:
            for m in files:
                if not m.isfile() or m.name not in names:continue
                r=names.pop(m.name)
                data=files.extractfile(m).read()
                corpus.verify_wav(data,int(r['durationMs']*16))
                (base/r['audio']).write_bytes(data)
                r['sha256']=hashlib.sha256(data).hexdigest()
        assert not names
        (base/'manifest.jsonl').write_text(''.join(json.dumps(x)+'\n' for x in rows))
        (root/'results/unheard-wav.json').write_text(json.dumps(rows,indent=2)+'\n')
        print('Verified',len(rows),'new WAV files')
