// Deliberately strict, uninterrupted full-chunk exposure at a declared rate.
const fs=require('node:fs')
const assert=require('node:assert/strict')
const {dataset,replay}=require('./replay.cjs')
const {evaluate}=require('./display.cjs')
const data=dataset(), result={}
for(const cps of [5,7,9]){
  const scores={}
  for(const k of ['index','restart','reset','textOnly','visible']){
    const rows=data.map(({events})=>evaluate(events,replay(events,k),{cps}))
    const sum=field=>rows.reduce((n,r)=>n+r[field],0)
    scores[k]={absent:sum('missing'),repeated:sum('repeat'),complete:sum('complete')}
  }
  result[cps]=scores
  console.log(cps,JSON.stringify(scores))
}
const path='results/reading.json'
if(process.argv.includes('--write'))fs.writeFileSync(path,JSON.stringify(result,null,2)+'\n')
assert.deepEqual(result,JSON.parse(fs.readFileSync(path)))
