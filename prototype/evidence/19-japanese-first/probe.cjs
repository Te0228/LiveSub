// Offline diagnostic, use known development recordings only. No estimates fed to the application.
const fs = require('node:fs')
const {load} = require('./work/load-eight.cjs')
const {JapaneseRecognizer} = load('asr/JapaneseRecognizer')
const {StreamingAudio} = load('asr/StreamingAudio')
const folder = '../16-japanese/work/corpus/'
const rows = fs.readFileSync(folder+'manifest.jsonl','utf-8').trim().split('\n').map(JSON.parse)
const onsets = [...['../17-japanese-speed/results/onset.json','../18-japanese-latency/results/fresh-onset.json','../18-japanese-latency/results/holdout-onset.json'].flatMap(p=>JSON.parse(fs.readFileSync(p)))].filter(x=>require('./split.json').excluded.includes(x.id))
const configs = [[1000,160],[800,80],[800,0],[800,240],[640,120],[1000,80]]
async function run(){
 const r = new JapaneseRecognizer()
 await r.init()
 const m = r.decoder
 for(const {id,vad} of onsets.reverse()){
  if(!Number.isFinite(vad)) continue
  const row = rows.find(x=>x.id===id)
  const b = fs.readFileSync(folder+row.audio),s=b.indexOf('data')+8
  const wave = new Float32Array(b.buffer.slice(b.byteOffset+s,b.byteOffset+s+b.readUInt32LE(s-4)))
  const gain = new StreamingAudio()
  r.reset()
  r.queue=()=>{}
  const out=[]
  for(let frame=0;frame*20<vad+860;frame++){
   const a=frame*320, block=wave.subarray(a,a+320),t=frame*20+20-vad
   r.feedAudio(block,gain.process(block).pcm)
   if(t<100||!r.frames||frame%2) continue
   const modes = configs.map(([crop,pad])=>{
     const samples=new Float32Array(Math.min(crop*16,r.frames*320)+pad*16)
     samples.set(r.audio.subarray(Math.max(0,r.frames*320-crop*16),r.frames*320))
     const stream=m.createStream(),st=performance.now()
     stream.acceptWaveform({samples,sampleRate:16000})
     m.decode(stream)
     const v=m.getResult(stream)
     return [!v.event||/Speech|UNK/.test(v.event)?v.text.trim():'',Math.round(performance.now()-st)]
   })
   out.push([t,r.frames,...modes])
  }
  console.log(JSON.stringify({id,configs,out}))
 }
}
run().catch(e=>{console.error(e);process.exitCode=1})
