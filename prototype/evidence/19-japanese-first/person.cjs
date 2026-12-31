// Test (a) generic prompt, (b) mark the name span, (c) no examples, only the name.
const {join} = require('node:path')
const {load} = require('../13-ready/load.cjs')
const {LlamaTranslator} = load('translation/LlamaTranslator')
const {BundledEngine} = load('BundledEngine')
const {readFileSync}=require('node:fs')
const topics=readFileSync('results/topic.jsonl','utf8').trim().split('\n').map(JSON.parse).filter(r=>/^彼/.test(r.topic))
const system='日语片段中的片假名是人名。请用简体中文音译这个人名。只写中文姓名，省略代词、助词和标点，不续写句子。'
const short='把日语人名音译成中文。只写人名。'
async function run(p){
 const server=new BundledEngine(join(__dirname,'work','next-pilot10-'+p),()=>{throw Error('server exited')})
 try{
  const {url,apiKey}=await server.start()
  const a=new LlamaTranslator(url,{apiKey,system})
  const b=new LlamaTranslator(url,{apiKey,system:short})
  for(const {topic} of topics.filter(x=>x.p===p)){
   const word=topic.match(/[ァ-ヶー]+/u)[0]
   const row={p,topic}
   for(const [key,model,input] of [['plain',a,topic],['span',a,topic.replace(word,'（'+word+'）')],['name',b,word],['context',b,topic]]){
    const t=performance.now()
    const text=await model.translate(input)
    row[key]=[text,Math.round(performance.now()-t)]
   }
   console.log(JSON.stringify(row))
  }
 }finally{await server.stop()}
}
run('2B').then(()=>run('0.8B')).catch(e=>{console.error(e);process.exitCode=1})
