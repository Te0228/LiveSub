// Playback is paced by the wall clock. The reference texts never enter the pipeline.
const fs = require('node:fs')
const { join } = require('node:path')
const { setTimeout: sleep } = require('node:timers/promises')
const { performance } = require('node:perf_hooks')
const electron = process.versions.electron ? require('electron') : null
const version=process.env.JA_VERSION
const {load,root}=version==='7'?require('../18-japanese-latency/work/load-base.cjs'):version==='8'?require('./work/load-eight.cjs'):require('../13-ready/load.cjs')
const compiled=version==='7'?join(__dirname,'../18-japanese-latency/work/baseline-out'):version==='8'?join(__dirname,'work/eight-out'):join(root,'out')
const { CaptionPipeline } = load('pipeline/CaptionPipeline')
const { BundledEngine } = load('BundledEngine')
const [profile, label, start = '25', count = '8'] = process.argv.slice(2)
const models = { '0.8B': 'Qwen3.5-0.8B-Q8_0.gguf', '2B': 'Qwen3.5-2B.Q3_K_M.gguf' }
if (!Object.hasOwn(models, profile) || !/^[a-z0-9-]+$/i.test(label || ''))
  throw Error('profile label [start count]')
const corpus = join(__dirname, '../16-japanese/work/corpus')
const out = join(__dirname, 'work', label + '-' + profile)
fs.mkdirSync(out)
fs.mkdirSync(join(out, 'models'))
fs.symlinkSync(join(root, 'resources/bin'), join(out, 'bin'))
fs.symlinkSync(join(root, 'resources/models/qwen', models[profile]), join(out, 'models/translator.gguf'))
const rows = fs.readFileSync(join(corpus, 'manifest.jsonl'), 'utf8').trim().split('\n').map(JSON.parse)
const engine = new BundledEngine(out, () => {
  throw Error('engine exited early')
})
let win
async function main() {
  if (electron) {
    const { app, BrowserWindow } = electron
    app.setPath('userData', out)
    await app.whenReady()
    app.dock?.hide()
    win = new BrowserWindow({
      show: false, frame: false, width: 556, height: 122, transparent: true,
      webPreferences: {
        preload: join(compiled, 'preload/overlay.js'),
        contextIsolation: true, sandbox: false, backgroundThrottling: false
      }
    })
    await win.loadFile(join(compiled, 'renderer/overlay/index.html'))
  }
  const { url, apiKey } = await engine.start()
  const pipeline = new CaptionPipeline({ llamaUrl: url, llamaApiKey: apiKey, sourceLanguage: 'ja' })
  await pipeline.init()
  const selected =
    start === 'example'
      ? rows.filter((r) => r.id === 1894)
      : start.includes(',')
        ? start.split(',').map((id) => rows.find((r) => r.id === +id))
        : rows.slice(+start, +start + +count)
  let events, origin, error, stages
  if (process.env.LIVESUB_JA_TIMING === '1')
    require('../17-japanese-speed/stages.cjs').record(pipeline, () => ({ origin, stages }))
  pipeline.on('recognition-error', (e) => {
    error = e
  })
  pipeline.on('unavailable', () => {
    error = new Error('translation failed')
  })
  pipeline.on('caption', (e) => {
    win?.webContents.send('caption:update', e)
    if (e.reset || (!e.isFinal && !e.translated)) return
    const last = events.at(-1)
    if (!e.isFinal && e.segment === last?.segment && e.translated === last?.translated) return
    events.push({ ms: Math.round(performance.now() - origin), ...e })
  })
  for (const row of selected) {
    pipeline.reset()
    events = []
    stages = []
    const wav = fs.readFileSync(
      start === 'example' ? join(root, 'build/example-ja.wav') : join(corpus, row.audio)
    )
    const pos = wav.indexOf('data') + 8
    const bytes = wav.readUInt32LE(pos - 4)
    const pcm = new Float32Array(wav.buffer.slice(wav.byteOffset + pos, wav.byteOffset + pos + bytes))
    const frames = Math.ceil(pcm.length / 320)
    let finishTrace
    if (win) {
      await sleep(100)
      finishTrace = await require('../14-metrics/trace.cjs').prepare(win.webContents)
    }
    origin = performance.now()
    let maxLate = 0, framesLate = 0
    for (let i = 0; i < frames + 125; i++) {
      const due = origin + (i + 1) * 20
      await sleep(Math.max(0, due - performance.now()))
      const late = performance.now() - due
      if (late > 20) framesLate++
      maxLate = Math.max(maxLate, late)
      if (error) throw error
      const buf = new Float32Array(320)
      buf.set(pcm.subarray(i * 320, (i + 1) * 320))
      pipeline.feedAudio(buf)
      // This probe measures only the first rendered translation. Do not
      // include these shortened traces in whole-recording scorecards.
      if (events.some(e => (e.translated.match(/[一-鿿]/g) || []).length >= 2)) {
        await sleep(160)
        pipeline.reset()
        break
      }
    }
    if (!events.some(e => (e.translated.match(/[一-鿿]/g) || []).length >= 2)) {
      const deadline = performance.now() + 6500
      while (pipeline.active || pipeline.finals.length || pipeline.draft || pipeline.japanese.busy) {
        if (performance.now() > deadline) throw Error('Pipeline did not drain')
        await sleep(10)
      }
    }
    if (error) throw error
    const result = {
      id: row.id,
      profile,
      durationMs: pcm.length / 16,
      maxLateMs: Math.round(maxLate),
      ...(win ? { framesLate } : {}),
      events,
      ...(stages.length ? { stages } : {}),
      trace: finishTrace ? await finishTrace(origin) : undefined
    }
    fs.appendFileSync(join(out, 'replay.jsonl'), JSON.stringify(result) + '\n')
    console.log(
      row.id,
      events[0]?.ms,
      events.filter((e) => e.isFinal).map((e) => [e.original, e.translated])
    )
  }
  pipeline.stop()
}
main()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(async () => {
    await engine.stop()
    if (electron) electron.app.exit(process.exitCode || 0)
    else process.exit(process.exitCode || 0)
  })
