"""Continue exactly the same ordering as unheard.json. No new sample seed."""
from pathlib import Path
import hashlib,json,sys,tarfile
from unheard import selection,root,corpus
from measure import results,first,profiles,groups,evaluate,render
from audit import audit
from uncertainty import describe
from prepare_unheard import generated

def next_batch():
    assert selection()==json.loads((root/'unheard.json').read_text())
    original=json.loads((root/'split.json').read_text())
    exclude=set().union(*original.values(),[r['id'] for r in json.loads((root.parent/'16-japanese/results/selection.json').read_text())])
    ids={r['id'] for r in map(json.loads,(root.parent/'16-japanese/results/references.jsonl').read_text().splitlines())}
    index={}
    for line in (results/'ja-recordings.tsv').read_text().splitlines():
        raw,file,n=line.split('\t')
        key=int(raw)
        if key in ids-exclude:
            index.setdefault(key,[]).append(dict(id=key,audio='audio/'+file,durationMs=int(n)/16))
    ordered=sorted([i for i in index if len(index[i])>=2],key=lambda i:hashlib.sha256(f'livesub-ja-v9-new-recording:{i}'.encode()).digest())
    assert [index[k][1] for k in ordered[:32]]==selection()
    batch=[index[k][1] for k in ordered[32:64]]
    assert len(batch)==len(set(r['audio'] for r in batch))==32
    return batch

def prepare():
    rows=next_batch()
    for script,text in generated():
        name=root/script.name.replace('new-','next-')
        text=text.replace('work/unheard','work/next')
        if not name.exists():name.write_text(text)
        assert name.read_text()==text
    path=root/'next.json'
    if not path.exists():path.write_text(json.dumps(rows,indent=2)+'\n')
    assert json.loads(path.read_text())==rows
    return rows

def extract():
    selection(True)
    rows=prepare()
    folder=root/'work/next'
    (folder/'audio').mkdir(exist_ok=True,parents=True)
    names={'test/'+Path(r['audio']).name:r for r in rows}
    with tarfile.open(corpus.source('ja_jp-test.tar.gz',None),'r|gz') as files:
        for m in files:
            if not m.isfile() or m.name not in names:continue
            r=names.pop(m.name)
            data=files.extractfile(m).read()
            corpus.verify_wav(data,int(r['durationMs']*16))
            (folder/r['audio']).write_bytes(data)
            r['sha256']=hashlib.sha256(data).hexdigest()
    assert not names
    (folder/'manifest.jsonl').write_text(''.join(json.dumps(x)+'\n' for x in rows))
    (results/'next-wav.json').write_text(json.dumps(rows,indent=2)+'\n')

def score(name,write=False):
    rows=prepare()
    recorded=json.loads((results/'next-wav.json').read_text())
    assert [{k:v for k,v in r.items() if k!='sha256'} for r in recorded]==rows
    assert len({r['sha256'] for r in recorded+json.loads((results/'unheard-wav.json').read_text())})==64
    groups['next']=[r['id'] for r in rows]
    for label in ['seven','eight',name]:
        for p in profiles:
            raw=list(map(json.loads,(results/f'next-{label}-{p}.jsonl').read_text().splitlines()))
            assert all(r['durationMs']==s['durationMs'] for r,s in zip(raw,rows,strict=True))
    data=evaluate('next',name)
    review=audit('next',name)
    for prefix,values in [('',data),('audit-',review)]:
        path=results/f'{prefix}next-{name}.json'
        if write:path.write_text(json.dumps(values,ensure_ascii=False,indent=2)+'\n')
        assert json.loads(path.read_text())==values
    return data,review

if __name__=='__main__':
    if sys.argv[1]=='--extract':extract()
    else:
        data,review=score(sys.argv[1],'--write' in sys.argv)
        print(render(data))
        print(describe(data))
        for p in profiles:print(p,[(v,r['matched'],r['cues']) for v,r in review[p].items()])
