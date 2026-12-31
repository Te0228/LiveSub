// All three ASRs see only already received samples. This isolates the earliest
// lexical signal from Qwen, the renderer and playback scheduling.
const fs = require('node:fs')
const {join} = require('node:path')
const sherpa = require('sherpa-onnx-node')
const {load} = require('../13-ready/load.cjs')
const {StreamingAudio} = load('asr/StreamingAudio')
const folder = join(__dirname,'../16-japanese/work')
const manifest = fs.readFileSync(join(folder,'corpus/manifest.jsonl'),'utf8').trim().split('\n').map(JSON.parse)
const mode=process.argv[2]
if (!['online','reazon','sense'].includes(mode))throw Error('mode')
const dir=join(folder,mode)
const modelConfig = {tokens:join(dir,'tokens.txt'),provider:'cpu',numThreads:2,debug:false}
if (mode==='sense')modelConfig.senseVoice={model:join(dir,'model.int8.onnx'),language:'ja',useInverseTextNormalization:true}
else modelConfig.transducer=Object.fromEntries(['encoder','decoder','joiner'].map(n=>[n,join(dir,fs.readdirSync(dir).find(x=>x.startsWith(n)&&x.endsWith('onnx')))]))
const online = mode==='online'
const opt={featConfig:{sampleRate:16000,featureDim:80},modelConfig,decodingMethod:'greedy_search'}
const rec=online?new sherpa.OnlineRecognizer(opt):new sherpa.OfflineRecognizer(opt)
const starts = ['../17-japanese-speed/results/onset.json','../18-japanese-latency/results/fresh-onset.json','results/development-onset.json'].flatMap(f=>JSON.parse(fs.readFileSync(f)))
for (const {id,vad} of starts){
 if(!require('./split.json').excluded.includes(id))throw Error('reserved')
 const row=manifest.find(x=>x.id===id)
 const b=fs.readFileSync(join(folder,'corpus',row.audio)),start=b.indexOf('data')+8
 const wav = new Float32Array(b.buffer.slice(b.byteOffset+start,b.byteOffset+start+b.readUInt32LE(start-4)))
 const gain=new StreamingAudio(),hist=[]
 let stream=rec.createStream(),last='',cost=0,steps=0
 for(let end=320;end<=wav.length;end+=320){
   const ms=end/16
   if(ms>vad+2000)break
   if(!online && ms%80!==0)continue
   const begin=performance.now()
   if(online){
     const pcm=gain.process(wav.subarray(end-320,end)).pcm
     stream.acceptWaveform({sampleRate:16000,samples:pcm})
     if(!rec.isReady(stream))continue
     while(rec.isReady(stream))rec.decode(stream)
   }else{
     stream=rec.createStream()
     const past=wav.subarray(Math.max(0,end-32000),end)
     const samples=new Float32Array(past.length+2560)
     samples.set(past)
     stream.acceptWaveform({sampleRate:16000,samples})
     rec.decode(stream)
   }
   steps++
   const text=rec.getResult(stream).text.trim()
   const elapsed=performance.now()-begin
   cost+=elapsed
   if(text!==last)hist.push([ms-vad,text,Math.round(elapsed)])
   last=text
 }
 console.log(JSON.stringify({id,mode,vad,steps,cost:Math.round(cost),hist}))
}
