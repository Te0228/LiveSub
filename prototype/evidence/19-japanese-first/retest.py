from measure import first,read,results,profiles
import json
def retest():
    offsets={r['id']:r['vad'] for g in ('test','reserve') for r in json.loads((results/f'{g}-onset.json').read_text())}
    data={}
    for p in profiles:
        base={r['id']:r for g in ['test','reserve'] for r in read(g,'pilot06',p)}
        rows=[json.loads(line) for line in (results/f'probe07-{p}.jsonl').read_text().splitlines()]
        assert [r['id'] for r in rows]==[1979,2004,1946,1859,1783,1890,1866,1726]
        values=[]
        for r in rows:
            key=r['id']
            f=first(r)
            values.append(dict(id=key,before=base[key]['ms'],prior=base[key]['text'],
                               now=round(f['t']-offsets[key]) if f else None,text=f['text'] if f else None))
        data[p]=values
    return data
if __name__=='__main__':
    data=retest()
    (results/'probe07.json').write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n')
    for k,rows in data.items():
        for r in rows: print(k,*r.values())
