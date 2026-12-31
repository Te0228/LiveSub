// Feed exactly the same raw samples as the second-pass model.
const {readFileSync} = require('node:fs')
const {createHash} = require('node:crypto')
const {load} = require('../13-ready/load.cjs')
const {JapaneseRecognizer} = load('asr/JapaneseRecognizer')
const assert = require('node:assert/strict')
async function run(){
  const r = new JapaneseRecognizer()
  await r.init()
  const d = r.decoder
  const warm = new Set()
  function recognize(samples){
    const began=performance.now()
    const s=d.createStream()
    s.acceptWaveform({sampleRate:16000,samples})
    d.decode(s)
    const v=d.getResult(s)
    return [!v.event||/Speech|UNK/.test(v.event)?v.text.trim():'',Math.round(performance.now()-began)]
  }
  for(const row of require('./results/rescore-inputs.json')){
    const raw=readFileSync(row.file)
    assert.equal(createHash('sha256').update(raw).digest('hex'),row.sha256)
    const at=raw.byteOffset+raw.indexOf('data')+8
    const audio=new Float32Array(raw.buffer.slice(at,at+raw.readUInt32LE(raw.indexOf('data')+4)))
    const windows=[]
    for(const ms of [600,1200,2400,4800]){
      const end=row.vad+ms
      if(end*16>audio.length)continue
      const samples=audio.subarray(Math.max(0,row.vad-320)*16,end*16)
      if(!warm.has(ms)){
        console.error('warm',ms,recognize(samples))
        warm.add(ms)
      }
      windows.push([ms,...recognize(samples)])
    }
    console.log(JSON.stringify({id:row.id,windows}))
  }
}
run().catch(e=>{console.error(e);process.exitCode=1})
