"""Offline contrast. No Japanese references are used by the live timing trials."""
from followup_report import results,root,profiles,replace
from asr import norm
from sacrebleu.metrics import CHRF,BLEU
import numpy as np
import jiwer,json,sys

def paired(metric,ref,systems):
    # Corpus-level paired bootstrap. Resample recordings, not individual tokens.
    n=len(ref)
    rng=np.random.default_rng(42)
    weights=rng.multinomial(n,np.full(n,1/n),size=2000)
    scores=[]
    samples=[]
    for sysout in systems:
        point=metric.corpus_score(sysout,[ref]).score
        scores.append(point)
        stats=np.asarray(metric._extract_corpus_statistics(sysout,[ref]),dtype=float)
        def compute(row):return metric._compute_score_from_stats(row.tolist()).score
        assert abs(compute(stats.sum(axis=0))-point)<1e-6
        samples.append(np.array([compute(row) for row in weights@stats]))
    low,high=np.percentile(samples[1]-samples[0],[2.5,97.5])
    return scores,dict(delta=round(scores[1]-scores[0],3),lo=round(float(low),3),hi=round(float(high),3),
                       signature=str(metric.get_signature()))

def report():
    keys=[r['id'] for r in json.loads((results/'next-wav.json').read_text())]
    ref={r['id']:r for r in map(json.loads,(root.parent/'16-japanese/results/references.jsonl').read_text().splitlines())}
    rows=list(map(json.loads,(results/'input-study13.jsonl').read_text().splitlines()))
    assert [(r['profile'],r['id']) for r in rows]==[(p,k) for p in profiles for k in keys]
    assert len(keys)==len(set(keys))==32
    asr=[r['recognized'] for r in rows[:32]]
    assert asr==[r['recognized'] for r in rows[32:]]
    assert all(r['provided']==ref[r['id']]['ja'] for r in rows)
    zh=[ref[k]['zh'] for k in keys]
    cer=jiwer.cer([norm(ref[k]['ja']) for k in keys],list(map(norm,asr)))
    lines=[f'整段日文识别 CER 为 {cer:.2%}。两档使用完全相同的两套日文。','',
        '| Qwen3.5 | 输入 | chrF++ | BLEU-zh | 无译文 | 使用第二模板 | 异常请求 | 翻译耗时 P50 / P95 ms |',
        '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |']
    summary=dict(cer=round(cer,6))
    changes=[]
    for p in profiles:
        outputs=[[r[k+'Translation'] for r in rows if r['profile']==p] for k in ('recognized','provided')]
        systems=[[r['text'] for r in out] for out in outputs]
        cf,dc=paired(CHRF(word_order=2),zh,systems)
        bl,db=paired(BLEU(tokenize='zh'),zh,systems)
        summary[p]=dict(chrFpp=dc,bleuZh=db)
        for i,out in enumerate(outputs):
            duration=sorted(r['ms'] for r in out)
            cells=[p,['整段识别','日文原稿'][i],f'{cf[i]:.2f}',f'{bl[i]:.2f}',sum(not t for t in systems[i]),
                   sum(len(r['attempts'])>1 for r in out),sum('error' in a for r in out for a in r['attempts']),
                   f'{duration[15]} / {duration[30]}']
            lines.append('| '+' | '.join(map(str,cells))+' |')
        def fmt(d):return f"{d['delta']:+.2f}（{d['lo']:+.2f} 至 {d['hi']:+.2f}）"
        changes.append(f'- {p} 换成日文原稿后，chrF++ 变化 {fmt(dc)}，BLEU-zh 变化 {fmt(db)}。')
    return '\n'.join(lines+['']+changes),summary

if __name__=='__main__':
    table,data=report()
    path=results/'input-study13.json'
    if '--preview' in sys.argv:print(table)
    else:
        if '--write' in sys.argv:path.write_text(json.dumps(data,indent=2)+'\n')
        assert json.loads(path.read_text())==data
        replace(root/'ALTERNATIVES.md','inputstudy',table,'--write' in sys.argv)
        print('Verified paired source transcripts, all 128 outputs and paired bootstrap')
