// Development prompt probe. Reuse local ggufs. No test references and no network service.
const {join} = require('node:path')
const {load} = require('../13-ready/load.cjs')
const {LlamaTranslator} = load('translation/LlamaTranslator')
const {BundledEngine} = load('BundledEngine')
const topics=['彼ウェールスは','マチピチは','エアイは','モササウルスは','パリでは','ヨーロッパは',
 '彼女ジュリアは','ベルリンは','ニューヨークは','クリスマスは','コンピューターは','カリウムは',
 'アインシュタインは','エネルギーは','ウイルスは','インフルエンザは','カナダは','マイクは']
const phrase='只写这个日语名词的简体中文译名。外来词用通行译法，人名用中文音译。不要续写或解释。'
async function run(p){
 const server=new BundledEngine(join(__dirname,'work','next-pilot10-'+p),()=>{throw Error('server exited')})
 try{
  const {url,apiKey}=await server.start()
  const base=new LlamaTranslator(url,{apiKey,sourceLanguage:'ja'})
  const retry=new LlamaTranslator(url,{apiKey,japaneseFallback:true})
  const noun=new LlamaTranslator(url,{apiKey,system:phrase})
  for(const topic of topics){
   const word=topic.match(/[ァ-ヶー]+/u)[0]
   const row={p,topic,word}
   for(const [key,model,source] of [['base',base,topic],['fallback',retry,topic],['name',retry,word],['noun',noun,word]]){
    const at=performance.now()
    const text=await model.translate(source)
    row[key]=[text,Math.round(performance.now()-at)]
   }
   console.log(JSON.stringify(row))
  }
 }finally{await server.stop()}
}
run('2B').then(()=>run('0.8B')).catch(e=>{console.error(e);process.exitCode=1})
