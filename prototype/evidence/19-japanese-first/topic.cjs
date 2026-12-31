// Compare contextual topic extraction while keeping the full subject in the prompt.
const {join} = require('node:path')
const {load} = require('../13-ready/load.cjs')
const {LlamaTranslator} = load('translation/LlamaTranslator')
const {BundledEngine} = load('BundledEngine')
const {readFileSync}=require('node:fs')
const rows=readFileSync('results/names.jsonl','utf8').trim().split('\n').map(JSON.parse)
const system='把日语片段的主题译成简体中文。根据上下文区分人名与地名。只输出名词，不加“是”，不写谓语。例：彼スミスは→史密斯，彼女アリスは→爱丽丝，東京では→东京。'
const extra=['彼ジョンは','彼女エマは','彼ルイスは','彼スコットは','彼アンダーソンは','彼女マリアは','彼ロンドンは','彼ジョージは','彼女ローズは','彼女グレースは']
async function run(p){
 const server=new BundledEngine(join(__dirname,'work','next-pilot10-'+p),()=>{throw Error('server exited')})
 try{
  const {url,apiKey}=await server.start()
  const names=new LlamaTranslator(url,{apiKey,system})
  for(const topic of [...rows.filter(x=>x.p===p).map(x=>x.topic),...extra]){
   const at=performance.now()
   const text=await names.translate(topic)
   const shown=/^[一-鿿]{2,8}$/.test(text)&&!/(是|为|叫)$/.test(text)?text:''
   console.log(JSON.stringify({p,topic,text,shown,ms:Math.round(performance.now()-at)}))
  }
 }finally{await server.stop()}
}
run('2B').then(()=>run('0.8B')).catch(e=>{console.error(e);process.exitCode=1})
