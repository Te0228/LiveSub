// Re-validate stored responses against the current guards, without inventing
// answers to requests that were not logged during the original study.
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {load}=require('../13-ready/load.cjs')
const {invalidJapaneseTranslation,simplifyJapaneseTranslation}=load('pipeline/Japanese')
const {alignWeekday}=load('pipeline/JapaneseOpening')
const lines=file=>readFileSync('results/'+file,'utf8').trim().split('\n').map(JSON.parse)
const changes=[]
let missing=0
for(const r of lines('input-study13.jsonl')){
  for(const kind of ['recognized','provided']){
    const s=r[kind]
    const input=r[kind+'Translation']
    const accepted=input.attempts.find(({answer:a})=>a&&/[一-鿿]/.test(a)&&!invalidJapaneseTranslation(s,a))
    if(!accepted && input.attempts.length<2)missing++
    const text=accepted?alignWeekday(s,simplifyJapaneseTranslation(accepted.answer)):''
    if(text!==input.text)changes.push({profile:r.profile,id:r.id,kind,before:input.text,after:text})
  }
}
const affected=[]
for(const p of ['0.8B','2B']){
  for(const row of lines('next-pilot13-'+p+'.jsonl')){
    for(const e of row.events){
      if(e.translated&&invalidJapaneseTranslation(e.original,e.translated))affected.push([p,row.id,e.original,e.translated])
    }
  }
}
console.log(JSON.stringify({changes,missing,affected},null,2))
assert.equal(missing,0)
assert.deepEqual(changes.map(r=>[r.profile,r.id,r.kind]),[
  ['0.8B',1825,'recognized'],['0.8B',1825,'provided'],['2B',1825,'provided']
])
assert.ok(changes.every(r=>r.after && (r.kind==='recognized' || !r.before)))
assert.equal(affected.length,0)
