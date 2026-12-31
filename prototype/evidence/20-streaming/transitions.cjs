const assert=require('node:assert/strict')
const fs=require('node:fs')
const {dataset,replay}=require('./replay.cjs')
const {evaluate}=require('./display.cjs')
const rows=dataset(), observed=fs.readFileSync('results/dom.jsonl','utf8').trim().split('\n').map(JSON.parse)
const out={}
for(const channel of ['simulation','electron']){
  const crossed={both:0,gained:0,lost:0,neither:0},differences=[]
  for(const [i,{id,profile,events}] of rows.entries()){
    const pair=['index','visible'].map(mode=>{
      const frames=channel==='simulation'?replay(events,mode):observed[i][mode].frames.map(f=>({
        ...f,segment:f.page?Number(f.page.split('/')[0]):undefined
      }))
      const result=evaluate(events,frames,100)
      return result.details.flatMap(d=>d.statuses.map(([text,draft,final])=>[d.segment,text,draft||final]))
    })
    assert.equal(pair[0].length,pair[1].length)
    for(const [j,[segment,text,before]] of pair[0].entries()){
      const [s,t,after]=pair[1][j]
      assert.deepEqual([segment,text],[s,t])
      const label=before?(after?'both':'lost'):(after?'gained':'neither')
      crossed[label]++
      if(before!==after)differences.push({id,profile,segment,chunk:j,text,label})
    }
  }
  out[channel]={crossed,differences}
  console.log(channel,crossed)
}
const path='results/transitions.json'
if(process.argv.includes('--write'))fs.writeFileSync(path,JSON.stringify(out,null,2)+'\n')
assert.deepEqual(out,JSON.parse(fs.readFileSync(path)))
