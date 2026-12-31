// Non-timed scheduling regression. Recordings are not fed back to the recognizer.
// Use the failed run's recognizer events and first two prompt responses.
// Its instrumentation did not record both name probes. Substitute each observed
// 2B pair in turn. This cannot identify unobserved responses from the original run.
const {readFileSync}=require('node:fs')
const {strict:assert}=require('node:assert')
const {setImmediate:tick}=require('node:timers/promises')
const {resolve}=require('node:path')
const {createRequire}=require('node:module')
const dep=createRequire(resolve('../../../package.json'))
const ts=dep('typescript')
const load=file=>{
  const source=readFileSync(file,'utf8')
  const exports={}
  const req=name=>name==='electron'?{}:name.startsWith('.')?load(resolve(file,'..',name+'.ts')):dep(name)
  const options={compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}
  const js=ts.transpileModule(source,options).outputText
  new Function('require','exports',js)(req,exports)
  return exports
}
const rows=file=>readFileSync('results/'+file+'-2B.jsonl','utf8').trim().split('\n').map(JSON.parse)
const input=rows('next-pilot12').find(x=>x.id===1898)
const trials=rows('race13')
const start=require('./results/next-onset.json').find(x=>x.id===input.id).vad
const limit=start+2150
const streams=['phraseTranslator','translator','personContext','personName']
async function run(Pipeline,trial){
  let now=0
  const q=[]
  const answers=input.stages.filter(x=>streams.includes(x.stage)&&x.at<limit)
  const extra=trial.stages.filter(x=>x.stage.startsWith('person'))
  assert.deepEqual(extra.map(x=>x.stage),['personContext','personName'])
  const actions=[]
  const pipeline=new Pipeline({sourceLanguage:'ja',llamaUrl:'http://127.0.0.1',translator:{}})
  for(const stage of streams){
    pipeline[stage]={translate:(text,_,signal)=>new Promise(resolve=>{
      const source=(stage.startsWith('person')?extra:answers).find(x=>x.stage===stage&&x.text===text)
      assert.ok(source,stage+' '+text)
      const end=now+source.end-source.at
      actions.push([stage,now-start,text])
      q.push([end,()=>{
        if(stage==='personName')actions.push(['waiting',end-start,pipeline.draft?.text||''])
        resolve(signal?.aborted?'':source.result)
      }])
    })}
  }
  const captions=[]
  pipeline.on('caption',ev=>{
    if(ev.translated && captions.at(-1)?.[1]!==ev.translated)captions.push([now-start,ev.translated])
  })
  for(const e of input.stages){
    if(e.stage==='partial'&&e.at<=limit)q.push([e.at,()=>pipeline.japanese.emit('partial',e.text)])
  }
  while(q.length){
    const [time,callback]=q.sort((a,b)=>a[0]-b[0]).shift()
    if(time>limit)break
    now=time
    callback()
    await tick()
  }
  pipeline.reset()
  return {actions,captions}
}
async function main(){
  const outputs=[]
  for(const tag of ['pilot12','pilot13']){
    const {CaptionPipeline}=load(resolve('work/'+tag+'-main/pipeline/CaptionPipeline.ts'))
    for(const [i,row] of trials.entries()){
      const trace=await run(CaptionPipeline,row)
      assert.ok(trace.actions.some(x=>x[0]==='personName'))
      outputs.push({tag,trial:i+1,...trace})
    }
  }
  console.log(JSON.stringify(outputs,null,2))
}
main().catch(e=>{console.error(e);process.exitCode=1})
