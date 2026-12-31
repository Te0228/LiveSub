// Counterfactual first request, not first paint. Does not simulate Qwen or the UI.
const fs = require('node:fs')
const {load} = require('../13-ready/load.cjs')
const {agreedOpening, japaneseOpening} = load('pipeline/JapaneseOpening')
const {japaneseDraft} = load('pipeline/Japanese')
const refs = new Map(fs.readFileSync('../16-japanese/results/references.jsonl','utf-8').trim().split('\n').map(s=>{const r=JSON.parse(s);return [r.id,r.ja.replace(/[。、]/gu,'')]}))
const rows = fs.readFileSync('work/sweep.jsonl','utf8').trim().split('\n').map(JSON.parse)
const configurations = rows[0].configs
const scores = configurations.map(()=>[])
for(const {id,out} of rows){
 const row = [id, refs.get(id).slice(0,8)]
 for(const [i] of configurations.entries()){
  let prev='', display='-'
  for(const [t,n,...modes] of out){
   const [text,cost] = modes[i]
   const draft = agreedOpening(prev,text)||japaneseDraft(prev,text)
   if (draft) {
    const match = refs.get(id).startsWith(draft)
    scores[i].push({id,match,t:t+cost,draft,local:japaneseOpening(draft)})
    display = (match?'':'!')+draft+':'+(t+cost)
    break
   }
   prev=text
  }
  row.push(display)
 }
 console.log(row.join(' '))
}
for(const [i,values] of scores.entries()){
 const hits=values.filter(x=>x.match)
 const xs=hits.map(x=>x.t).sort((a,b)=>a-b)
 console.log(configurations[i], rows.length, values.length, hits.length, xs.filter(n=>n<=450).length, xs[Math.ceil(xs.length/2)-1])
}
