const fs=require('node:fs')
const assert=require('node:assert/strict')
const {dataset,replay}=require('./replay.cjs')
const {evaluate}=require('./display.cjs')
const data=fs.readFileSync('results/dom.jsonl','utf8').trim().split('\n').map(JSON.parse)
const rows=dataset()
assert.equal(data.length,rows.length)
const delays=[],gaps=[],rtts=[]
const counts={}
for(const [i,record] of data.entries()){
  const {events,id,tag,profile}=rows[i]
  assert.equal(record.id,id)
  assert.equal(record.tag,tag)
  assert.equal(record.profile,profile)
  assert.equal(events.length,record.actual.length)
  events.forEach((e,j)=>delays.push(Math.abs(e.ms-record.actual[j])))
  for(const k of ['index','visible']){
    const trace=record[k]
    gaps.push(trace.maxGapMs)
    rtts.push(trace.syncRttMs)
    const frames=trace.frames.map(({t,page,text})=>({t,text,segment:page?Number(page.split('/')[0]):undefined}))
    for(const d of [0,100,500,1000]){
      const s=((counts[d]??={})[k]??={complete:0,missing:0,repeat:0,n:0,total:0,differ:0})
      const actual=evaluate(events,frames,d)
      const ideal=evaluate(events,replay(events,k),d)
      for(const key of ['complete','missing','repeat','n','total'])s[key]+=actual[key]
      if(['complete','missing','repeat'].some(key=>actual[key]!==ideal[key]))s.differ++
    }
  }
}
function stats(a){
  a.sort((x,y)=>x-y)
  return {n:a.length,p95:+a[Math.ceil(.95*a.length)-1].toFixed(3),max:+a.at(-1).toFixed(3)}
}
const result={dispatchAbsMs:stats(delays),maxGapMs:stats(gaps),syncRttMs:stats(rtts),counts}
console.log(JSON.stringify(result))
const path='results/dom-score.json'
if(process.argv.includes('--write'))fs.writeFileSync(path,JSON.stringify(result,null,2)+'\n')
assert.deepEqual(result,JSON.parse(fs.readFileSync(path)))
