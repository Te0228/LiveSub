const fs=require('node:fs')
const assert=require('node:assert/strict')
const {dataset,replay,plain,pages,lcp,select}=require('./replay.cjs')
const rows=dataset()
function evaluate(events,frames,threshold,policy='raw') {
  const end=frames.at(-1).t
  let missing=0, repeat=0, total=0, complete=0, n=0, required=0
  const details=[]
  for(const e of events.filter(e=>e.isFinal && e.translated)){
    // Segment-specific, contiguous, literal chunks from the fixed final pagination.
    // A chunk may appear as a substring of a larger draft (including joined endings).
    const lines=pages.pages(e.translated).map(plain).filter(Boolean)
    assert.equal(new Set(lines).size,lines.length)
    let count=0
    const statuses=[]
    for(const line of lines){
      // Merge adjacent DOM states containing the same final chunk. Merely
      // switching the final flag or appending text does not restart exposure.
      const spans=[]
      for(let i=0;i+1<frames.length;i++){
        const f=frames[i]
        if(f.segment!==e.segment || !f.text || !plain(f.text).includes(line))continue
        const prev=spans.at(-1)
        if(prev?.end===f.t)prev.end=frames[i+1].t
        else spans.push({start:f.t,end:frames[i+1].t})
      }
      const minimum=typeof threshold==='number'?threshold:1000*Array.from(line).length/threshold.cps
      const seen=spans.filter(span=>span.end-span.start>=minimum && span.end>span.start)
      const draft=seen.some(span=>span.start<e.ms)
      const final=seen.some(span=>span.end>e.ms)
      const duplicated=seen.length>1
      if(!draft)required++
      if(duplicated)repeat++
      if(!seen.length){missing++;count++}
      total++
      statuses.push([line,draft,final,duplicated])
    }
    if(!count)complete++
    n++
    details.push({segment:e.segment,statuses})
  }
  const first=frames.find(f=>f.text && (f.text.match(/[一-鿿]/gu)||[]).length>=2 &&
    events.some(e=>e.segment===f.segment && e.isFinal && e.translated))
  // char-NE on the target event stream, separate from page coverage.
  let erased=0, length=0
  for(const e of events.filter(e=>e.isFinal && e.translated)){
    const group=Array.from(select(events.filter(x=>x.segment===e.segment),policy))
    let old=''
    for(const x of group){
      const t=Array.from(x.translated)
      const prefix=lcp(Array.from(old),t)
      erased+=Array.from(old).length-prefix.length
      old=x.translated
    }
    length+=Array.from(e.translated).length
  }
  return {n,complete,total,missing,required,repeat,first:first?.t??null,erased,length,end:Math.round(end),details}
}
const systems=[['index'],['restart'],['reset'],['textOnly'],['visible'],['visible','la2'],['visible','mask1'],['visible','mask2'],['visible','mask10']]
function summarize(data) {
  const out={}
  for(const [mode,policy] of systems) {
    const name=policy??mode
    const s=data.map(r=>r[name])
    const sum=k=>s.reduce((v,r)=>v+r[k],0)
    const delays=s.flatMap((r,i)=>r.first!==null&&data[i].visible.first!==null?[r.first-data[i].visible.first]:[]).sort((a,b)=>a-b)
    out[name]={segments:sum('n'),complete:sum('complete'),chunks:sum('total'),absent:sum('missing'),
      repeated:sum('repeat'),delays:delays.length,deltaP50:delays[Math.ceil(delays.length/2)-1],
      charNE:+(sum('erased')/sum('length')).toFixed(4)}
  }
  return out
}
if(require.main===module){
  const scores={}
  for(const threshold of [0,100,500,1000]){
    const data=rows.map(({tag,id,profile,events})=>{
      const result={tag,id,profile}
      for(const [mode,policy] of systems) result[policy??mode]=evaluate(events,replay(events,mode,policy),threshold,policy)
      return result
    })
    scores[threshold]={all:summarize(data),earlier:summarize(data.slice(0,64)),diagnostic:summarize(data.slice(64)),
      byProfile:Object.fromEntries(['0.8B','2B'].map(p=>[p,summarize(data.filter(r=>r.profile===p))]))}
    console.log(threshold)
    console.table(scores[threshold].all)
    if(threshold===100){
      for(const r of data)if(r.index.missing!==r.visible.missing || r.restart.repeat!==r.visible.repeat)
        console.log(r.id,r.profile,'missing',r.index.missing,r.visible.missing,'repeat',r.restart.repeat,r.visible.repeat)
      scores.cases=data.map(r=>({id:r.id,profile:r.profile,tag:r.tag,
        counts:Object.fromEntries(systems.map(([mode,policy])=>{
          const k=policy??mode
          const {first,missing,complete,repeat}=r[k]
          return [k,[first,missing,complete,repeat]]
        }))}))
    }
  }
  const path='results/display.json'
  if(process.argv.includes('--write'))fs.writeFileSync(path,JSON.stringify(scores,null,2)+'\n')
  assert.deepEqual(scores,JSON.parse(fs.readFileSync(path)))
}
exports.evaluate=evaluate
