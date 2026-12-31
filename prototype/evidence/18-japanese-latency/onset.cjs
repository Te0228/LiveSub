// Independently estimate speech on the reference recordings. This never feeds the app.
const fs = require('node:fs')
const { join } = require('node:path')
const { createHash } = require('node:crypto')
const { Vad } = require('sherpa-onnx-node')
const model = join(__dirname, '../17-japanese-speed/work/silero_vad.onnx')
if (
  createHash('sha256').update(fs.readFileSync(model)).digest('hex') !==
  '2623a2953f6ff3d2c1e61740c6cdb7168133479b267dfef114a4a3cc5bdd788f'
)
  throw Error('Unexpected VAD weights')
const corpus = join(__dirname, '../16-japanese/work/corpus')
const rows = fs
  .readFileSync(join(corpus, 'manifest.jsonl'), 'utf8')
  .trim()
  .split('\n')
  .map(JSON.parse)
const refs = fs
  .readFileSync(join(__dirname, '../16-japanese/results/references.jsonl'), 'utf8')
  .trim()
  .split('\n')
  .map(JSON.parse)
const configs = [0.35, 0.5, 0.65].map(
  (threshold) =>
    new Vad(
      {
        sileroVad: {
          model,
          threshold,
          minSilenceDuration: 0.24,
          minSpeechDuration: 0.16,
          windowSize: 512,
          maxSpeechDuration: 30
        },
        sampleRate: 16000,
        numThreads: 1,
        provider: 'cpu',
        debug: false
      },
      40
    )
)
const out = []
const indexes = process.argv[2] === 'holdout'
  ? [37, 72, 107, 142, 177, 212, 247, 282]
  : [36, 71, 106, 141, 176, 211, 246, 281]
for (const index of indexes) {
  const row = rows[index]
  const wav = fs.readFileSync(join(corpus, row.audio))
  const start = wav.indexOf('data') + 8
  const pcm = new Float32Array(
    wav.buffer.slice(wav.byteOffset + start, wav.byteOffset + start + wav.readUInt32LE(start - 4))
  )
  if (row.id !== refs[index].id || pcm.length / 16 !== refs[index].durationMs)
    throw Error('Reference mismatch')
  let peak = 0
  for (const v of pcm) peak = Math.max(peak, Math.abs(v))
  const normal = pcm.map((v) => (v * 0.7) / peak)
  const estimates = configs.map((detector) => {
    detector.reset()
    for (let i = 0; i + 512 <= normal.length; i += 512)
      detector.acceptWaveform(normal.subarray(i, i + 512))
    detector.flush()
    return detector.isEmpty() ? null : detector.front().start / 16
  })
  out.push({ id: row.id, rms: refs[index].onsetMs, estimates, vad: estimates[1] })
}
console.log(JSON.stringify(out, null, 2))
