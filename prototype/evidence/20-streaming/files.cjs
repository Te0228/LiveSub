// Offline file-mode smoke test with an actual local llama.cpp process.
const {load,root}=require('../13-ready/load.cjs')
const {join,resolve}=require('node:path')
const fs=require('node:fs')
const assert=require('node:assert/strict')
const {BundledEngine}=load('BundledEngine')
const {LlamaTranslator}=load('translation/LlamaTranslator')
const {readSubtitle,translateSubtitle,saveSubtitle}=load('SubtitleFile')
async function main() {
  for(const profile of ['0.8B','2B']){
    const dir=resolve('work/blind-current-'+profile)
    const engine=new BundledEngine(dir,()=>{throw Error('unexpected exit')})
    try{
      const {url,apiKey}=await engine.start()
      for(const language of ['ja','en']){
        const name=language==='ja'?'日语':'英语'
        const translator=new LlamaTranslator(url,{apiKey,sourceLanguage:language,
          system:`将一条${name}字幕译成简体中文。只输出该条字幕的忠实译文，保留数字、否定、专名及行内标签。不要添加编号、时间戳、空行或解释。`,
          maxTokens:256,timeoutMs:15000})
        const signal=new AbortController().signal
        const input=language==='ja'?['今日は月曜日です。','明日は雨が降りません。']:['There are three apples.','The door is closed.']
        for(const format of ['srt','vtt']){
          const path=join(dir,language+'.'+format)
          const sep=format==='srt'?',':'.'
          const body=input.map((t,i)=>[i+1,'00:00:0'+(i*3)+sep+'000 --> 00:00:0'+(i*3+2)+sep+'500',t].join('\n')).join('\n\n')
          fs.writeFileSync(path,(format==='vtt'?'WEBVTT\n\n':'')+body+'\n')
          const parsed=await readSubtitle(path,signal)
          const result=await translateSubtitle(parsed,(s,signal)=>translator.translate(s,undefined,signal),signal,()=>{})
          const saved=path+'.zh-Hans.'+format
          await saveSubtitle(saved,result.text,signal)
          const checked=await readSubtitle(saved,signal)
          assert.equal(checked.cues.length,2)
          assert.equal(result.total,2)
          assert.deepEqual(checked.parts.filter(t=>t.includes('-->')),parsed.parts.filter(t=>t.includes('-->')))
          console.log(JSON.stringify({profile,language,format,...result}))
        }
      }
    }finally{await engine.stop()}
  }
}
main().catch(e=>{console.error(e);process.exitCode=1})
