"""Repeat a frozen build on *known* fourth-group recordings, keeping first-run annotations."""
from followup_report import root,results,replace,verify_files,profiles
from followup_review import collect,review
from followup import score
from measure import render
from uncertainty import describe,p50
import json,sys

def lines(filename):
    return list(map(json.loads,(results/filename).read_text().splitlines()))

def preflight(mode, build='pilot12'):
    assert build in ('pilot12','pilot13','pilot14')
    verify_files('next.lock')
    verify_files('next-review.lock')
    verify_files(f'next-{build}.lock')
    previous={(x['id'],x['screen']):x for x in lines('review-next-pilot10.jsonl')}
    for version in ('pilot12','pilot13'):
        if version==build:break
        for x in lines(f'review-next-{version}.jsonl'):
            key=x['id'],x['screen']
            if key in previous: assert previous[key]==x
            previous[key]=x
    items,_=collect('next',build)
    extra=[s for k,s in items.items() if k not in previous]
    if mode=='mask':
        print('New texts',len(extra))
        for i,s in enumerate(extra,1):print(i,s['screen'],s['ja'],s['zh'])
        return
    if mode=='label':
        path=root/f'work/labels-next-{build}-new.txt'
        notes=path.read_text().splitlines() if extra else []
        for i,(s,note) in enumerate(zip(extra,notes,strict=True),1):
            idx,grade,why=note.split(' ',2)
            assert int(idx)==i and grade in ('A','B','C','D') and why
            previous[s['id'],s['screen']]=s|{'grade':grade,'reason':why}
        with (results/f'review-next-{build}.jsonl').open('x') as f:
            for key in items:print(json.dumps(previous[key],ensure_ascii=False),file=f)
        return
    for r in lines(f'review-next-{build}.jsonl'):
        k=r['id'],r['screen']
        if k in previous:assert previous[k]==r
    data,_=score(build)
    first=review('next',build)
    out=[render(data),describe(data),first]
    counts=[f"{p} 有 {sum(r['framesLate'] for r in lines(f'next-{build}-{p}.jsonl'))} 帧迟到超过 20 ms" for p in profiles]
    out.append(f"对同样的录音和首屏复用上次判断 {len(items)-len(extra)} 条。新增 {len(extra)} 条单列补判。"+'，'.join(counts)+'。')
    for p in profiles:
        rs=lines(f'next-{build}-{p}.jsonl')
        late_ids={r['id'] for r in rs if r['framesLate']}
        assert [r['id'] for r in rs]==[r['id'] for r in data[p]['raw'][build]]
        if late_ids:
            baseline,current=[p50([row['ms'] for row in data[p]['raw'][tag] if row['id'] not in late_ids]) for tag in ('seven',build)]
            peak=max(r['maxLateMs'] for r in rs)
            ids='、'.join(map(str,sorted(late_ids)))
            out.append(f'时钟敏感性检查。{p} 的录音 {ids} 有送帧迟到，最大 {peak} ms。只在这里排除对应的两版同题记录，余下 {len(rs)-len(late_ids)} 对 P50 为 {baseline} → {current} ms。主表保留全部样本。')
    replace(root/'ALTERNATIVES.md',build.replace('pilot','dev'),'\n\n'.join(out),mode=='write')
    if build=='pilot14':
        summary=['| Qwen3.5 | 七版 P50 | 当前 P50 | 缩短 | 当前 P95 | 半秒内正确 | 全部首屏正确 |',
                 '| --- | ---: | ---: | ---: | ---: | ---: | ---: |']
        for p in profiles:
            pair=data[p]['pairs']['seven']
            grade,=[r.split('|') for r in first.splitlines() if r.startswith(f'| {p} | {build} |')]
            cells=[p,pair['before']['p50'],pair['after']['p50'],f"{pair['reduction']:.1f}%",
                   pair['after']['p95'],grade[8].strip()+'/32',grade[3].strip()+'/32']
            summary.append('| '+' | '.join(map(str,cells))+' |')
        replace(root.parents[2]/'README.md','current14','\n'.join(summary),mode=='write')
    print('Verified paired dev replay, reuse of original ratings, frame timing and tables')

if __name__=='__main__':
    args=sys.argv[1:]
    version=args.pop(0) if args and args[0].startswith('pilot') else 'pilot12'
    preflight(args[0][2:] if args else 'verify',version)
