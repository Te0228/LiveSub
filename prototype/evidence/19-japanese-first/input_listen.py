"""Side-by-side offline audio review for the same 32 records. Never generates live captions."""
from followup_report import root,results,profiles
from review import audio_file, read_samples
from difflib import SequenceMatcher
import hashlib,json

def spans(a,b):
    pairs=[[],[]]
    for op,i,j,k,l in SequenceMatcher(None,a,b,autojunk=False).get_opcodes():
        for out,part in zip(pairs,[a[i:j],b[k:l]]):
            if part:out.append([part,op!='equal'])
    return pairs

rows=list(map(json.loads,(results/'input-study13.jsonl').read_text().splitlines()))
refs={r['id']:r['zh'] for r in map(json.loads,(root.parent/'16-japanese/results/references.jsonl').read_text().splitlines())}
cases=[]
for key in json.loads((results/'next-wav.json').read_text()):
    k=key['id']
    items={r['profile']:r for r in rows if r['id']==k}
    assert set(items)==set(profiles)
    path=root/'work/next'/key['audio']
    assert hashlib.sha256(path.read_bytes()).hexdigest()==key['sha256']
    audio,_=audio_file(read_samples(path),0)
    r=items['2B']
    cases.append(dict(id=k,sources=spans(r['recognized'],r['provided']),zh=refs[k],
        outputs={p:[items[p][kind+'Translation'] for kind in ['recognized','provided']] for p in profiles},
        audio=audio,duration=key['durationMs']))
text=json.dumps(cases,ensure_ascii=False,separators=(',',':')).replace('<',r'\u003c')
output=root/'work/日语原稿与识别稿对照.html'
output.write_text((root/'input_listen.html').read_text().replace('/*CORPUS*/',text))
print(output,len(cases),output.stat().st_size)
