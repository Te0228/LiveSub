// Offline ASR quality only. Event times are audio offsets, never wall time.
const { load, root } = require('./load.cjs')
const fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict')
const { CaptionPipeline } = load('pipeline/CaptionPipeline')
const { SherpaStreamingRecognizer } = load('asr/SherpaStreamingRecognizer')
const { StreamingAudio } = load('asr/StreamingAudio')
const [tag, from = '0', to = '349', dest = 'data'] = process.argv.slice(2)
assert.ok(tag === 'agc' || tag === 'app')
const data = path.resolve(__dirname, '../10-bench/fleurs')
const manifest = fs
  .readFileSync(path.join(data, 'data/manifest.jsonl'), 'utf8')
  .trim()
  .split('\n')
  .map(JSON.parse)
assert.equal(manifest.length, 349)
const live = tag === 'app'
const modelDir = path.join(root, 'resources/models', live ? 'sherpa-streaming-en' : 'sherpa-streaming-zh-en')
const gain = new StreamingAudio()
let events, ms, firstRequest
// An immediate stand-in logs eligibility. segments.py runs real models on all finals.
const pipe = live
  ? new CaptionPipeline({
      modelDir,
      translator: {
        translate: async (text) => {
          firstRequest ??= { ms, text }
          return 'draft'
        }
      }
    })
  : null
const asr = live ? pipe.recognizer : new SherpaStreamingRecognizer()
function get(row) {
  const buf = fs.readFileSync(path.join(data, row.wav))
  let k = 12
  while (k + 8 <= buf.length) {
    const size = buf.readUInt32LE(k + 4)
    if (buf.toString('ascii', k, k + 4) === 'data') {
      const samples = size / 4
      const audio = new Float32Array(Math.ceil((2560 + samples + 32000) / 320) * 320)
      for (let i = 0; i < samples; i++) audio[i + 2560] = buf.readFloatLE(k + 8 + i * 4)
      return { audio, samples }
    }
    k += 8 + size + (size % 2)
  }
  throw Error(row.wav)
}
;(async () => {
  if (live) await pipe.init()
  else await asr.init(modelDir)
  for (const kind of ['partial', 'final']) asr.on(kind, (txt) => events.push({ kind, ms, txt }))
  fs.mkdirSync(dest, { recursive: true })
  const file = path.join(dest, tag + '.jsonl')
  fs.writeFileSync(file, '')
  for (const row of manifest.slice(Number(from), Number(to))) {
    const { audio, samples } = get(row)
    if (live) pipe.reset()
    else {
      asr.reset()
      gain.reset()
    }
    events = []
    firstRequest = undefined
    for (let j = 0; j < audio.length; j += 320) {
      ms = (j + 320) / 16 - 160
      const frame = audio.subarray(j, j + 320)
      if (live) {
        pipe.feedAudio(frame)
        if (pipe.active) await new Promise(setImmediate)
      } else asr.feedAudio(gain.process(frame).pcm)
    }
    const parts = events.filter((x) => x.kind === 'final').map((x) => x.txt)
    const out = parts.join(' ')
    fs.appendFileSync(file, JSON.stringify({ id: row.id, samples, out, events, firstRequest }) + '\n')
  }
  if (live) pipe.stop()
  else asr.stop()
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
