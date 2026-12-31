// Counterfactual page edits isolate index shifts, deletions and uncovered drafts.
// The gold page is prescribed by the edit position, independently of the policy.
const fs = require('node:fs')
const assert = require('node:assert/strict')
const {pages,plain}=require('./replay.cjs')
const {correctedCaptionPage: visible,displayedCaptionPrefix: record}=pages
const algorithms={
  index:p=>p,
  restart:()=>0,
  reset:(p,y,x)=>x.slice(0,p).map(plain).join('')===y.slice(0,p).map(plain).join('')?p:0,
  textOnly:(p,y,x)=>{
    const old=x.map(plain).join('')
    for(let i=0;i<p;i++)if(!old.startsWith(y.slice(0,i+1).map(plain).join('')))return i
    return p
  },
  visible
}
const scores={}
function check(type,x,y,page,gold){
  const s=scores[type]??={n:0}
  s.n++
  for(const [key,fn] of Object.entries(algorithms)){
    const selected=fn(page,y,x)
    const counts=s[key]??={early:0,exact:0,late:0}
    counts[selected<gold?'early':selected>gold?'late':'exact']++
  }
}
for(let size=2;size<=8;size++){
  const x=Array.from({length:size},(_,i)=>'第'+(i+1)+'项支出300')
  for(let page=1;page<size;page++){
    const seen=x.slice(0,page+1)
    for(let i=0;i<page;i++){
      for(const [name,from,to] of [['substitution','300','500'],['truncation','300','30'],['deletion','支出300','支出']]){
        const y=x.slice()
        y[i]=x[i].replace(from,to)
        check(name,seen,y,page,i)
      }
      const y=x.slice()
      y[i]=x[i].replace('支出','未支出')
      check('polarity',seen,y,page,i)
    }
    check('append',seen,[...x,'新增一项'],page,page)
    const reflow=x.slice()
    reflow[1]=reflow[0].slice(-1)+reflow[1]
    reflow[0]=reflow[0].slice(0,-1)
    check('reflow',seen,reflow,page,page)
    // A later draft rewrote a skipped page. Only its current page was rendered.
    const changed=x.slice()
    changed[0]='撤销第一项'
    const logged=record(seen.slice(0,page),changed.slice(0,page),changed[page])
    assert.deepEqual(logged,seen.slice(0,page))
    check('unrenderedRevision',logged,changed,page,0)
  }
}
for(const row of Object.values(scores))assert.equal(row.visible.exact,row.n)
const path='results/checks.json'
if(process.argv.includes('--write'))fs.writeFileSync(path,JSON.stringify(scores,null,2)+'\n')
assert.deepEqual(scores,JSON.parse(fs.readFileSync(path)))
for(const [name,row] of Object.entries(scores))console.log(name,row.n,...Object.keys(algorithms).map(k=>row[k].exact))
