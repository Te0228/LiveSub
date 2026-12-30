// Repeat the captured ASR events through the real phrase scheduler.
const { load } = require('./load.cjs')
const { CaptionPipeline } = load('pipeline/CaptionPipeline')
const fs = require('node:fs'),
  assert = require('node:assert/strict')
const rows = fs.readFileSync(process.argv[2], 'utf8').trim().split('\n').map(JSON.parse)
let finals
const pipe = new CaptionPipeline({ translator: { translate: async (s) => s }, llamaUrl: '' })
pipe.on('caption', (e) => {
  if (e.isFinal) finals.push(e.original)
})
;(async () => {
  for (const r of rows) {
    pipe.reset()
    finals = []
    for (const e of r.events) {
      pipe.recognizer.emit(e.kind, e.txt)
      if (pipe.active) await new Promise(setImmediate)
    }
    assert.equal(finals.join(' '), r.out)
    console.log(JSON.stringify({ id: r.id, finals }))
  }
})().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
