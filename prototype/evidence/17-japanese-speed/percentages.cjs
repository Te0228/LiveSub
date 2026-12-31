// Independent whole-clip check of the acoustic percentage rule. The decoder
// never receives transcripts or dataset IDs, including during the two probes.
const fs = require('node:fs')
const { join } = require('node:path')
const { load } = require('../13-ready/load.cjs')
const { JapaneseRecognizer } = load('asr/JapaneseRecognizer')
const { confirmPercentage } = load('asr/JapanesePercentage')
const corpus = join(__dirname, '../16-japanese/work/corpus')

async function main() {
  const recognizer = new JapaneseRecognizer()
  await recognizer.init()
  const decoder = recognizer.decoder
  const decode = async (samples) => {
    const stream = decoder.createStream()
    stream.acceptWaveform({ sampleRate: 16000, samples })
    return await decoder.decodeAsync(stream)
  }
  const rows = fs.readFileSync(join(corpus, 'manifest.jsonl'), 'utf8').trim().split('\n')
  for (const line of rows) {
    const { id, audio } = JSON.parse(line)
    const wav = fs.readFileSync(join(corpus, audio))
    const pos = wav.indexOf('data') + 8
    const offset = wav.byteOffset + pos
    const samples = new Float32Array(wav.buffer.slice(offset, offset + wav.readUInt32LE(pos - 4)))
    const result = await decode(samples)
    const text = result.text.trim()
    const extra = []
    const confirmed = await confirmPercentage(
      text, result.tokens, result.timestamps, samples, new Map(),
      async (clip) => {
        const probe = await decode(clip)
        extra.push(probe.text)
        if (!probe.event || /Speech|UNK/.test(probe.event)) return probe.text
      }
    )
    console.log(JSON.stringify({ id, text, extra, corrected: confirmed?.join('') }))
  }
  recognizer.stop()
}
main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
