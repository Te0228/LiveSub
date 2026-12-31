"""Independent speakers/recording files. Keep the scoring code of both prior trials intact."""
import hashlib,json,sys
from prepare_unheard import generated
from unheard import selection
from measure import root,results,groups,evaluate,render,profiles
from audit import audit
from uncertainty import describe

def install():
    for path,text in generated():
        assert path.read_text()==text
    rows=selection()
    ids=[r['id'] for r in rows]
    assert len(ids)==32
    wavs=json.loads((results/'unheard-wav.json').read_text())
    assert [{k:v for k,v in w.items() if k!='sha256'} for w in wavs]==rows
    assert len(set(w['sha256'] for w in wavs))==len(wavs)
    groups['unheard']=ids
    return rows

def verify(tag, write=False):
    manifest=install()
    data=evaluate('unheard',tag)
    checked=audit('unheard',tag)
    for name in ('seven','eight',tag):
        for profile in profiles:
            rows=list(map(json.loads,(results/f'unheard-{name}-{profile}.jsonl').read_text().splitlines()))
            assert all(r['durationMs']==ref['durationMs'] for r,ref in zip(rows,manifest,strict=True))
    for prefix,values in [('',data),('audit-',checked)]:
        path=results/f'{prefix}unheard-{tag}.json'
        if write:path.write_text(json.dumps(values,ensure_ascii=False,indent=2)+'\n')
        assert json.loads(path.read_text())==values
    return data,checked

if __name__=='__main__':
    data,checked=verify(sys.argv[1],'--write' in sys.argv)
    print(render(data))
    print(describe(data))
    for p,ds in checked.items():
        print(p,[(k,v['matched'],v['cues'],v['matchingNonCue'])for k,v in ds.items()])
