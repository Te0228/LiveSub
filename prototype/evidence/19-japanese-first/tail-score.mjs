import {timeline} from '../14-metrics/metrics.mjs'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const measures=[]
for (const tag of process.argv.slice(2)) {
  const rows=JSON.parse(readFileSync('results/'+tag+'.json'))
  assert.deepEqual(rows.map(x=>[x.id,x.profile]),[[1898,'2B'],[1866,'0.8B'],[1866,'2B']])
  for(const version of ['old','new']){
    const m={tag,version,shown:0,shifts:0,short:0,pages:0,removed:0,gap:0,peak:0}
    for(const row of rows){
      const {spans,shifts,pages,removed}=timeline(row[version].frames)
      assert.ok(shifts!==null)
      m.shifts+=shifts
      m.short+=pages.filter(p=>p.short[7]).length
      m.pages+=pages.length
      m.removed+=removed
      m.gap+=pages.reduce((n,p)=>n+p.gapMs[7],0)
      m.peak=Math.max(m.peak,...pages.map(p=>p.peak))
      if(row.id===1898)m.shown=spans.filter(f=>f.text.includes('撒谎')).reduce((n,f)=>n+f.next-f.t,0)
    }
    m.shown=Math.round(m.shown)
    m.gap=Math.round(m.gap)
    measures.push(m)
  }
}
console.log(JSON.stringify(measures))
