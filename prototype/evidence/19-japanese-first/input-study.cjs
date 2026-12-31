// Offline input ablation only. Never run this script in the streaming benchmark.
// The translator gets the Japanese transcript OR the Japanese ASR, never the Chinese target.
const {readFileSync}=require('node:fs')
const {join}=require('node:path')
const {createHash}=require('node:crypto')
const assert=require('node:assert/strict')
const {load}=require('../13-ready/load.cjs')
const {JapaneseRecognizer}=load('asr/JapaneseRecognizer')
const {LlamaTranslator}=load('translation/LlamaTranslator')
const {BundledEngine}=load('BundledEngine')
const {japaneseInput,invalidJapaneseTranslation,simplifyJapaneseTranslation,alignWeekday}=load('pipeline/Japanese')
const day=alignWeekday??load('pipeline/JapaneseOpening').alignWeekday
const utterances=require('./results/next-wav.json')
const japanese=new Map(readFileSync('../16-japanese/results/references.jsonl','utf8').trim().split('\n').map(s=>{
  const {id,ja}=JSON.parse(s)
  return [id,ja]
}))
async function sourceList(){
  const recognizer=new JapaneseRecognizer()
  await recognizer.init()
  try{
    return utterances.map(({id,audio,sha256,durationMs})=>{
      const buf=readFileSync('work/next/'+audio)
      assert.equal(createHash('sha256').update(buf).digest('hex'),sha256)
      const offset=buf.indexOf('data')+8
      const samples=new Float32Array(buf.buffer.slice(buf.byteOffset+offset,buf.byteOffset+offset+buf.readUInt32LE(offset-4)))
      assert.equal(samples.length,durationMs*16)
      const start=performance.now()
      const stream=recognizer.decoder.createStream()
      stream.acceptWaveform({sampleRate:16000,samples})
      recognizer.decoder.decode(stream)
      const recognized=recognizer.decoder.getResult(stream).text.trim()
      return {id,recognized,provided:japanese.get(id),asrMs:Math.round(performance.now()-start)}
    })
  }finally{recognizer.stop()}
}
async function trial(profile,rows){
  const engine=new BundledEngine(join(__dirname,'work','next-pilot13-'+profile),()=>{throw Error('unexpected server exit')})
  try{
    const {apiKey,url}=await engine.start()
    const model=new LlamaTranslator(url,{apiKey,sourceLanguage:'ja'})
    const alternate=new LlamaTranslator(url,{apiKey,japaneseFallback:true})
    await model.translate('今日は日曜日です。')
    async function translate(source){
      const start=performance.now()
      const input=japaneseInput(source)
      const attempts=[]
      let text=''
      if(source){
        for(const m of [model,alternate]){
          try{
            const answer=await m.translate(input)
            attempts.push({answer})
            if(answer && /[一-鿿]/.test(answer) && !invalidJapaneseTranslation(source,answer)){
              text=day(source,simplifyJapaneseTranslation(answer))
              break
            }
          }catch(e){attempts.push({error:e.name,message:e.message})}
        }
      }
      return {text,attempts,ms:Math.round(performance.now()-start)}
    }
    for(const [i,row] of rows.entries()){
      const record={profile,...row}
      const mode=['recognized','provided']
      if(i%2)mode.reverse()
      for(const k of mode)record[k+'Translation']=await translate(row[k])
      console.log(JSON.stringify(record))
    }
  }finally{await engine.stop()}
}
async function main(){
  const rows=await sourceList()
  assert.equal(rows.length,32)
  for(const p of ['0.8B','2B'])await trial(p,rows)
}
main().catch(e=>{console.error(e);process.exitCode=1})
