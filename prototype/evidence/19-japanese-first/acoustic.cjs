// Diagnostic only. VAD locates the measurement interval, not an app input.
// Fixed left context, no samples after the probe. Record all hypotheses.
const {readFileSync} = require('node:fs')
const {createHash} = require('node:crypto')
const {load} = require('../13-ready/load.cjs')
const {JapaneseRecognizer} = load('asr/JapaneseRecognizer')
const {strict: assert} = require('node:assert')
const group = process.argv[2] || 'next'
assert(['next','unheard'].includes(group))
const data = require('./results/'+group+'-wav.json')
const onsets = require('./results/'+group+'-onset.json')
const configs = [[640,160],[640,0],[640,80],[640,240],[480,160],[800,160],[660,160],[640,'fade']]
async function run(){
  const r = new JapaneseRecognizer()
  await r.init()
  const decoder = r.decoder
  for(const {id,vad} of onsets){
    const {audio,sha256} = data.find(x=>x.id===id)
    const wav=readFileSync('work/'+group+'/'+audio)
    assert.equal(createHash('sha256').update(wav).digest('hex'),sha256)
    const start=wav.byteOffset+wav.indexOf('data')+8
    const pcm=new Float32Array(wav.buffer.slice(start,start+wav.readUInt32LE(wav.indexOf('data')+4)))
    const hist=[]
    for(let end=Math.ceil((vad+120)/20)*20;end<=vad+500;end+=20){
      const modes=[]
      for(const [ms,pad] of configs){
        const tail=pcm.subarray(Math.max(0,(end-ms)*16),end*16)
        const samples=new Float32Array(tail.length+(pad==='fade'?160:pad)*16)
        samples.set(tail)
        if(pad==='fade'){
          for(let i=0;i<640;i++) samples[tail.length+i]=tail[tail.length-1-i]*(1-i/640)
        }
        const now=performance.now()
        const s=decoder.createStream()
        s.acceptWaveform({sampleRate:16000,samples})
        decoder.decode(s)
        const out=decoder.getResult(s)
        modes.push([!out.event||/Speech|UNK/.test(out.event)?out.text.trim():'',Math.ceil(performance.now()-now)])
      }
      hist.push([end-vad,...modes])
    }
    console.log(JSON.stringify({id,configs,hist}))
  }
}
run().catch(e=>{console.error(e);process.exitCode=1})
