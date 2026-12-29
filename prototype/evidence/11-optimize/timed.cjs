// Audio is revealed to the production pipeline at 1x speed. The time origin is first speech.
const { performance } = require('node:perf_hooks')
const { setTimeout: sleep } = require('node:timers/promises')
const { load, pair } = require('./load.cjs')
const fs = require('node:fs')
const url = process.env.LIVESUB_LLAMA_URL
const file = process.argv[2]
const { CaptionPipeline } = load('pipeline/CaptionPipeline')
const { LlamaTranslator } = load('translation/LlamaTranslator')
const translator = new LlamaTranslator(url, { timeoutMs: 4500 })
const pipe = new CaptionPipeline({ llamaUrl: url, translator })
async function replay(id, rep) {
  const { audio, second, end } = pair(id)
  pipe.reset()
  const events = [],
    asr = []
  const start = performance.now() + 160
  const ms = () => Number((performance.now() - start).toFixed(2))
  let previous = ''
  const handle = (e) => {
    if (e.reset) return
    if (e.translated && (e.translated !== previous || e.isFinal)) events.push({ ...e, ms: ms() })
    else if (e.isFinal) events.push({ ...e, ms: ms() })
    previous = e.translated
  }
  pipe.on('caption', handle)
  const capture = (text) => asr.push({ text, ms: ms() })
  pipe.recognizer.on('final', capture)
  for (let i = 0; i < audio.length; i += 320) {
    const wait = start + (i + 320 - 2560) / 16 - performance.now()
    if (wait > 0) await sleep(wait)
    pipe.feedAudio(audio.subarray(i, i + 320))
  }
  for (let j = 0; j < 500 && (pipe.active || pipe.finals.length || pipe.draft); j++) await sleep(10)
  pipe.off('caption', handle)
  pipe.recognizer.off('final', capture)
  const row = { id, rep, second, end, events, asr }
  console.log(JSON.stringify(row))
  fs.appendFileSync(file, JSON.stringify(row) + '\n')
}
;(async () => {
  await pipe.init()
  await translator.translate('The show will start soon.')
  fs.writeFileSync(file, '', { flag: 'wx' })
  for (let rep = 1; rep <= Number(process.argv[3] || 3); rep++)
    for (let i = 1; i <= 3; i++) await replay(i, rep)
  pipe.stop()
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
