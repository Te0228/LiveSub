"""Secondary analysis only. Resample paired recording IDs, never treat models as independent."""
from random import Random
from statistics import median
from math import ceil
from measure import profiles, evaluate
import sys

def p50(items):
    ordered = sorted(x for x in items if x is not None)
    return ordered[(len(ordered)-1)//2] if ordered else None

def bootstrap(before, after, draws=20000):
    assert len(before)==len(after)
    rng=Random(20270101)
    n=len(before)
    reductions=[]
    for _ in range(draws):
        ids=rng.choices(range(n), k=n)
        a=p50(before[i] for i in ids)
        b=p50(after[i] for i in ids)
        if a and b is not None:
            reductions.append(100*(1-b/a))
    reductions.sort()
    def quant(p):
        return round(reductions[ceil(len(reductions)*p)-1],1)
    return [quant(.025),quant(.975)]

def describe(data):
    lines=[]
    for profile in profiles:
        compare=data[profile]['pairs']['seven']
        a,b=compare['before'],compare['after']
        pairs=[(x,y) for x,y in zip(a['values'],b['values'],strict=True) if x and y is not None]
        lo,hi=bootstrap(a['values'],b['values'])
        typical=100*(1-b['median']/a['median'])
        relative=median(100*(1-y/x) for x,y in pairs)
        lines.append(f"- {profile} 首显 P50 降幅的配对自举 95% 区间为 {lo}% 至 {hi}%。按常规中位数计算缩短 {typical:.1f}%，逐条降幅的中位数为 {relative:.1f}%，其中 {sum(y*2<=x for x,y in pairs)}/{len(pairs)} 条用时减半。")
    return '\n'.join(lines)

if __name__=='__main__':
    print(describe(evaluate(*sys.argv[1:3])))
