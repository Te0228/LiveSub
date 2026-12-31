"""Version-masked, single-reviewer diagnostic. It never selects a candidate."""
import collections
import hashlib
import json
import sys
from measure import first,profiles,root,results

versions=['seven','eight','pilot08']
meanings={'A':'有信息且与原文相符','B':'只有提示或指代','C':'明显错误或凭空添加','D':'不确定或残缺','X':'未显示'}

def collect():
    refs={r['id']:r for r in map(json.loads,(root.parent/'16-japanese/results/references.jsonl').read_text().splitlines())}
    ids=[r['id'] for r in json.loads((root/'unheard.json').read_text())]
    offsets={r['id']:r['vad'] for r in json.loads((results/'unheard-onset.json').read_text())}
    items={}
    assignments={}
    for profile in profiles:
        for name in versions:
            rows=list(map(json.loads,(results/f'unheard-{name}-{profile}.jsonl').read_text().splitlines()))
            assert [r['id'] for r in rows]==ids
            labels=[]
            for row in rows:
                frame=first(row)
                if not frame:
                    labels.append((None,None))
                    continue
                key=row['id']
                text=frame['text']
                code=hashlib.sha256(f'livesub-masked:{key}:{text}'.encode()).hexdigest()
                item=dict(id=key,ja=refs[key]['ja'],zh=refs[key]['zh'],screen=text)
                assert items.setdefault(code,item)==item
                labels.append((code,round(frame['t']-offsets[key])))
            assignments[profile,name]=labels
    return dict(sorted(items.items())),assignments

def masked(items):
    return [dict(index=k,**v) for k,v in enumerate(items.values(),1)]

def table():
    items,assignments=collect()
    reviewed=list(map(json.loads,(results/'reviews.jsonl').read_text().splitlines()))
    assert [dict((k,v) for k,v in row.items() if k not in ('grade','reason')) for row in reviewed]==masked(items)
    assert all(row['grade'] in 'ABCD' and len(row['grade'])==1 and row['reason'] for row in reviewed)
    grades={code:row['grade'] for code,row in zip(items,reviewed,strict=True)}
    grades[None]='X'
    rows=['| 模型 | 版本 | 有信息且相符 | 仅提示 | 明显错误 | 不确定 | 无首屏 | 500 ms 内有信息且相符 | 1 秒内有信息且相符 |',
          '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |']
    for (p,name),pairs in assignments.items():
        counts=collections.Counter(grades[code] for code,ms in pairs)
        by=[sum(grades[code]=='A' and 0<=ms<=limit for code,ms in pairs) for limit in (500,1000)]
        title={'seven':'第七版','eight':'第八版'}.get(name,name)
        rows.append('| '+' | '.join(map(str,[p,title,*[counts[k] for k in meanings],*by]))+' |')
    return '\n'.join(rows)

if __name__=='__main__':
    if '--mask' in sys.argv:
        items,_=collect()
        hidden=masked(items)
        (root/'work/masked.jsonl').write_text(''.join(json.dumps(r,ensure_ascii=False)+'\n' for r in hidden))
        print(len(hidden),'unique recording/screen pairs')
    elif '--label' in sys.argv:
        hidden=list(map(json.loads,(root/'work/masked.jsonl').read_text().splitlines()))
        notes=(root/'work/labels.txt').read_text().splitlines()
        with (results/'reviews.jsonl').open('x') as output:
            for sample,line in zip(hidden,notes,strict=True):
                index,grade,reason=line.split(' ',2)
                assert int(index)==sample['index'] and grade in 'ABCD'
                print(json.dumps(dict(**sample,grade=grade,reason=reason),ensure_ascii=False),file=output)
    else:
        print(table())
