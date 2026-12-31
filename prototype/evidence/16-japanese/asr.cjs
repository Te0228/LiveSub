// Quality of the pinned model given each entire reference clip. No MT or timing.
const fs = require('node:fs')
const { join } = require('node:path')
const sherpa = require('sherpa-onnx-node')
const dir = join(__dirname, '../../../resources/models/sensevoice-ja')
const corpus = join(__dirname, 'work/corpus')
const out = process.argv[2]
if (!out || fs.existsSync(out)) throw Error('Choose a new JSONL output file')
const decoder = new sherpa.OfflineRecognizer({
  featConfig: { sampleRate: 16000, featureDim: 80 },
  modelConfig: {
    senseVoice: { model: join(dir, 'model.int8.onnx'), language: 'ja', useInverseTextNormalization: true },
    tokens: join(dir, 'tokens.txt'), numThreads: 2, provider: 'cpu', debug: false
  },
  decodingMethod: 'greedy_search'
})
for (const line of fs.readFileSync(join(corpus, 'manifest.jsonl'), 'utf8').trim().split('\n')) {
  const { id, audio } = JSON.parse(line)
  const wav = fs.readFileSync(join(corpus, audio))
  const pos = wav.indexOf('data') + 8
  const start = wav.byteOffset + pos
  const samples = new Float32Array(wav.buffer.slice(start, start + wav.readUInt32LE(pos - 4)))
  const stream = decoder.createStream()
  stream.acceptWaveform({ sampleRate: 16000, samples })
  decoder.decode(stream)
  fs.appendFileSync(out, JSON.stringify({ id, text: decoder.getResult(stream).text.trim() }) + '\n')
}
