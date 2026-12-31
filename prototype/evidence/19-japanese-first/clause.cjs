// Japanese modality probe. Only Japanese source strings and static instructions enter Qwen.
const {join}=require('node:path')
const {readFileSync}=require('node:fs')
const {load}=require('../13-ready/load.cjs')
const {LlamaTranslator}=load('translation/LlamaTranslator')
const {BundledEngine}=load('BundledEngine')
const {lostNegation}=load('pipeline/Japanese')
const source=readFileSync('results/input-study13.jsonl','utf8').trim().split('\n').map(JSON.parse).find(r=>r.id===1825)
const examples=[source.provided,source.recognized,
 '明日までに申請書を提出しなければなりません。',
 '予約しなければなりませんが、料金はかかりません。',
 '薬を飲む前に説明書を読まなくてはいけません。',
 '東京に行くには、ここで電車を乗り換えなければなりません。',
 '子供が一人で外に出ないように、保護者が注意しなければなりません。',
 '駅に着いたら、次の電車が何時に出発するか確認しなければなりません。']
const instruction='把日语译成简体中文。句中的双重否定表示必须做某事。明确谁做什么，保留条件，不能添加内容，只写译文。'
const options=[{sourceLanguage:'ja'},{japaneseFallback:true}]
function mark(source){
  return source.replace(/([一-鿿]{2,}して)(?=[ぁ-んァ-ヶ一-鿿])/g,'$1、')
}
async function run(profile){
 const engine=new BundledEngine(join(__dirname,'work','next-pilot13-'+profile),()=>{throw Error('unexpected server exit')})
 try{
   const {url,apiKey}=await engine.start()
   for(const [mode,optionsForMode] of options.entries()){
     const model=new LlamaTranslator(url,{apiKey,...optionsForMode})
     for(const [index,text] of examples.entries()){
       if(mark(text)===text)continue
       const at=performance.now()
       const output=await model.translate(mark(text))
       console.log(JSON.stringify({profile,index,mode,text,marked:mark(text),output,blocked:lostNegation(text,output),ms:Math.round(performance.now()-at)}))
     }
   }
 }finally{await engine.stop()}
}
run('0.8B').then(()=>run('2B')).catch(e=>{console.error(e);process.exitCode=1})
