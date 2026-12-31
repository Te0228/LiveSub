// Censored at each recorded first-screen probe. A source diagnostic only.
// Log instrumentation omitted empty ASR updates, so reset on large gaps.
const fs=require('node:fs'), assert=require('node:assert/strict')
const {load}=require('../13-ready/load.cjs')
const {JapaneseEvidence}=load('pipeline/JapaneseEvidence')
const {agreedOpening}=load('pipeline/JapaneseOpening')
const {agreedJapaneseHead,japaneseDraft}=load('pipeline/Japanese')
const norm=s=>Array.from(s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'')).slice(0,2).join('')
const refs=new Map(fs.readFileSync('../16-japanese/results/references.jsonl','utf8').trim().split('\n').map(s=>{
  const {id,ja}=JSON.parse(s);return [id,norm(ja)]
}))
const times=new Map(require('./results/blind-onset.json').map(r=>[r.id,r.vad]))
function pick(row){
  const evidence=new JapaneseEvidence()
  let prior='',last=-Infinity,count=0,run=0
  const found={}
  for(const {at,stage,text} of row.stages) {
    if(!['partial','final'].includes(stage))continue
    if(at-last>100 || stage==='final'){
      prior='';count=run=0;evidence.observe('')
      if(stage==='final')continue
    }
    last=at
    count=text===prior?count+1:1
    const k=norm(text)
    run=k===norm(prior)?run+1:1
    evidence.observe(text)
    const candidate=agreedOpening(prior,text,count)||japaneseDraft(prior,text)||agreedJapaneseHead(prior,text)
    for(const [method,head] of Object.entries({
      la2:run>=2?k:'',la4:run>=4?k:'',la6:run>=6?k:'',
      words:norm(candidate),evidence:evidence.contested(candidate)?'':norm(candidate)
    }))if(Array.from(head).length===2)found[method]??={ms:at-times.get(row.id),head,match:head===refs.get(row.id)}
    prior=text
  }
  return {id:row.id,...found}
}
const result={}
for(const profile of ['0.8B','2B']){
  const rows=fs.readFileSync('results/blind-current-'+profile+'.jsonl','utf8').trim().split('\n').map(JSON.parse)
  assert.deepEqual(rows.map(r=>r.id),[...times.keys()])
  const details=rows.map(pick)
  const scores={}
  for(const method of ['la2','la4','la6','words','evidence']){
    const a=details.map(r=>r[method]).filter(Boolean)
    const early=a.filter(r=>r.ms>=0&&r.ms<=500)
    scores[method]={match:a.filter(r=>r.match).length,incorrect:a.filter(r=>!r.match).length,
      none:32-a.length,negative:a.filter(r=>r.ms<0).length,by500:early.filter(r=>r.match).length,
      incorrectBy500:early.filter(r=>!r.match).length}
  }
  console.table(scores)
  result[profile]={scores,details}
}
const path='results/source.json'
if(process.argv.includes('--write'))fs.writeFileSync(path,JSON.stringify(result,null,2)+'\n')
assert.deepEqual(result,JSON.parse(fs.readFileSync(path)))
