// Hidden Electron playback. The wall clock begins at WAV sample 0.
const { app, BrowserWindow } = require('electron')
const { load, pair, root } = require('./load.cjs')
const fs = require('node:fs'),
  path = require('node:path')
const { setTimeout: sleep } = require('node:timers/promises')
const { performance } = require('node:perf_hooks')
const { CaptionPipeline } = load('pipeline/CaptionPipeline')
const { LlamaTranslator } = load('translation/LlamaTranslator')
const url = process.env.LIVESUB_LLAMA_URL
const llm = new LlamaTranslator(url, { timeoutMs: 4500 })
const pipe = new CaptionPipeline({
  llamaUrl: url,
  modelDir: path.join(root, 'resources/models/sherpa-streaming-en'),
  translator: llm
})
const dest = process.argv[2]
const fleurs = path.resolve(__dirname, '../10-bench/fleurs')
const manifest = fs
  .readFileSync(path.join(fleurs, 'data/manifest.jsonl'), 'utf8')
  .trim()
  .split('\n')
  .map(JSON.parse)
const out = path.join(process.env.BASE === '1' ? path.join(__dirname, 'baseline') : root, 'out')
function voice(index) {
  const row = manifest[index],
    b = fs.readFileSync(path.join(fleurs, row.wav))
  let k = 12
  while (b.toString('ascii', k, k + 4) !== 'data') {
    const n = b.readUInt32LE(k + 4)
    k += 8 + n + (n % 2)
  }
  const size = b.readUInt32LE(k + 4) / 4
  const audio = new Float32Array(320 * Math.ceil((size + 32000 + 2560) / 320))
  for (let i = 0; i < size; i++) audio[i + 2560] = b.readFloatLE(k + 8 + i * 4)
  return { id: row.id, audio, end: size / 16 }
}
let win
const tracing = process.env.LIVESUB_TRACE === '1'
async function replay({ id, audio, end, second, layout, resetSample }) {
  pipe.reset()
  win.webContents.send('caption:update', { reset: true })
  await sleep(75)
  const events = [],
    finals = [],
    requests = [],
    draws = []
  const finishTrace = tracing ? await require('../14-metrics/trace.cjs').prepare(win.webContents) : null
  const start = performance.now() + 160
  const ms = () => +(performance.now() - start).toFixed(2)
  const translate = llm.translate.bind(llm)
  pipe.translator = {
    translate: (text, ...args) => {
      requests.push([ms(), text])
      return translate(text, ...args)
    }
  }
  let last = '',
    framesLate = 0,
    worst = 0,
    firstSource
  const onCaption = (e) => {
    if (e.reset) {
      if (layout) win.webContents.send('caption:update', e)
      return
    }
    if (tracing && e.isFinal) finals.push([e.segment, e.original, e.translated])
    firstSource ??= ms()
    win.webContents.send('caption:update', e)
    if (!e.translated || (!e.isFinal && last === e.translated)) return
    last = e.translated
    const c = { ...e, ms: ms() }
    events.push(c)
    // Confirm actual DOM text after two animation frames, not just IPC delivery.
    draws.push(
      win.webContents
        .executeJavaScript(
          `new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(document.querySelector('[data-segment="${e.segment}"] .caption-translated')?.textContent))))`
        )
        .then((text) => {
          if (text && c.translated.includes(text)) {
            c.draw = ms()
            c.shown = text
          }
        })
    )
  }
  pipe.on('caption', onCaption)
  for (let j = 0; j < audio.length; j += 320) {
    const want = (j + 320 - 2560) / 16
    const delay = want - ms()
    if (delay > 0) await sleep(delay)
    const lag = ms() - want
    if (lag > 20) framesLate++
    worst = Math.max(worst, lag)
    if (j === resetSample) pipe.reset()
    pipe.feedAudio(audio.subarray(j, j + 320))
    if (!tracing && !second && !process.env.FULL && events.some((x) => x.draw && /[一-鿿].*[一-鿿]/.test(x.shown))) break
  }
  if (second || process.env.FULL || tracing)
    for (let k = 0; k < 500 && (pipe.active || pipe.finals.length || pipe.draft); k++) await sleep(10)
  if (tracing && (pipe.active || pipe.finals.length || pipe.draft)) throw Error('Pipeline did not drain')
  await Promise.all(draws)
  pipe.off('caption', onCaption)
  const row = { id, end, second, firstSource, events, requests, framesLate, worst }
  if (finishTrace) {
    row.trace = await finishTrace(start)
    row.finals = finals
    if (layout) row.layout = layout
  }
  fs.appendFileSync(dest, JSON.stringify(row) + '\n')
  console.log(id, events[0]?.draw, events[0]?.original, events[0]?.translated)
}
app
  .whenReady()
  .then(async () => {
    app.dock?.hide()
    win = new BrowserWindow({
      show: false,
      width: process.env.BASE === '1' ? 1100 : 556,
      height: process.env.BASE === '1' ? 160 : 122,
      transparent: true,
      frame: false,
      webPreferences: {
        preload: path.join(out, 'preload/overlay.js'),
        contextIsolation: true,
        sandbox: false,
        backgroundThrottling: false
      }
    })
    await win.loadFile(path.join(out, 'renderer/overlay/index.html'))
    const player = tracing ? await require('../14-metrics/player.cjs').player(voice, manifest) : null
    await pipe.init()
    await llm.translate('The show will start soon.')
    fs.writeFileSync(dest, '', { flag: 'wx' })
    const n = Number(process.argv[3] || 24)
    for (let i = 0; i < n; i++) await replay(voice(process.env.EXTRA ? i : 50 + i * 12))
    if (!process.env.SKIP_PAIRS) for (let i = 1; i <= 3; i++) await replay({ id: 'pair-' + i, ...pair(i) })
    if (player) await replay(player)
    pipe.stop()
    win.destroy()
    app.quit()
  })
  .catch((e) => {
    console.error(e)
    app.exit(1)
  })
