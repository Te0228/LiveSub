// Real-time recording of the production renderer. The player backdrop displays
// only the source waveform, clock and attribution. It never supplies text.
const { app, BrowserWindow } = require('electron')
const { load, root } = require('./load.cjs')
const fs = require('node:fs'),
  path = require('node:path')
const { setTimeout: sleep } = require('node:timers/promises')
const { performance } = require('node:perf_hooks')
const { CaptionPipeline } = load('pipeline/CaptionPipeline'),
  { PcmFrames } = load('asr/PcmFrames')
const { LlamaTranslator } = load('translation/LlamaTranslator')
const url = process.env.LIVESUB_LLAMA_URL
const pipeline = new CaptionPipeline({
  llamaUrl: url,
  modelDir: path.join(root, 'resources/models/sherpa-streaming-en')
})
const frames = new PcmFrames()
const dir = process.argv[2]
const fleurs = path.resolve(__dirname, '../10-bench/fleurs')
const manifest = fs
  .readFileSync(path.join(fleurs, 'data/manifest.jsonl'), 'utf8')
  .trim()
  .split('\n')
  .map(JSON.parse)
function source(id) {
  const row = manifest.find((r) => r.id === id)
  const b = fs.readFileSync(path.join(fleurs, row.wav))
  let k = 12
  while (b.toString('ascii', k, k + 4) !== 'data') {
    const n = b.readUInt32LE(k + 4)
    k += 8 + n + (n % 2)
  }
  return b.subarray(k + 8, k + 8 + b.readUInt32LE(k + 4))
}
const silence = (ms) => Buffer.alloc(ms * 64)
const first = Buffer.concat([silence(160), source(1746), silence(900)])
const pcm = Buffer.concat([first, silence(160), source(1906), silence(2700)])
const length = pcm.length / 64
const bars = Array.from({ length: 163 }, (_, i) => {
  let peak = 0
  for (
    let j = Math.floor(((pcm.length / 4) * i) / 163) * 4;
    j < Math.floor(((pcm.length / 4) * (i + 1)) / 163) * 4;
    j += 4
  )
    peak = Math.max(peak, Math.abs(pcm.readFloatLE(j)))
  return peak
})
function player(bars, length) {
  const c = document.querySelector('#recording canvas').getContext('2d')
  const time = document.querySelector('#recording time')
  function label(ms) {
    return '00:' + String(Math.floor(ms / 1000)).padStart(2, '0')
  }
  const max = Math.max(...bars)
  window.paint = (ms) => {
    c.clearRect(0, 0, 1304, 104)
    bars.forEach((v, i) => {
      const h = Math.max(5, 94 * Math.pow(v / max, 0.35))
      c.fillStyle = i / bars.length < ms / length ? '#89f5d7' : '#ffffff48'
      c.beginPath()
      c.roundRect(i * 8, 52 - h / 2, 4, h, 2)
      c.fill()
    })
    time.textContent = label(ms) + '   /   ' + label(length)
  }
  window.paint(0)
}
app
  .whenReady()
  .then(async () => {
    app.dock?.hide()
    fs.mkdirSync(dir)
    fs.writeFileSync(path.join(dir, 'source.f32'), pcm)
    const out = path.join(root, 'out')
    const win = new BrowserWindow({
      show: false,
      width: 720,
      height: 360,
      transparent: true,
      frame: false,
      webPreferences: {
        preload: path.join(out, 'preload/overlay.js'),
        contextIsolation: true,
        sandbox: false,
        backgroundThrottling: false
      }
    })
    const wc = win.webContents
    await win.loadFile(path.join(out, 'renderer/overlay/index.html'))
    const background = fs.readFileSync(path.join(__dirname, 'player.html'), 'utf8')
    await wc.executeJavaScript(
      "document.body.insertAdjacentHTML('afterbegin'," +
        JSON.stringify(background) +
        ');(' +
        player.toString() +
        ')(' +
        JSON.stringify(bars) +
        ',' +
        length +
        ')'
    )
    await pipeline.init()
    await new LlamaTranslator(url).translate('The show will start soon.')
    await wc.capturePage()
    const start = performance.now()
    const now = () => Math.round(performance.now() - start)
    let prior = ''
    pipeline.on('caption', (e) => {
      wc.send('caption:update', e)
      if (e.translated && (prior !== e.translated || e.isFinal)) {
        console.log(now(), e.isFinal, e.original, e.translated)
        prior = e.translated
      }
    })
    const record = async () => {
      let i = 0
      const timeline = []
      while (now() < length) {
        const ms = now()
        await wc.executeJavaScript('window.paint(' + ms + ')')
        const img = await wc.capturePage()
        const time = now()
        if (img.isEmpty()) throw Error('Empty frame')
        const filename = 'screen-' + i + '.jpg'
        fs.writeFileSync(path.join(dir, filename), img.toJPEG(94))
        timeline.push({ time, filename })
        i++
        await sleep(Math.max(0, ms + 40 - now()))
      }
      const timelineText = timeline
        .map(
          ({ time, filename }, i) =>
            "file '" +
            filename +
            "'\nduration " +
            Math.max(0.001, ((timeline[i + 1]?.time ?? length) - (i ? time : 0)) / 1000)
        )
        .join('\n')
      fs.writeFileSync(
        path.join(dir, 'frames.txt'),
        timelineText + "\nfile '" + timeline.at(-1).filename + "'\n"
      )
      console.log('recorded', i, length, timeline[0], timeline.at(-1))
    }
    const video = record()
    let late = 0
    for (let i = 0; i + 1280 <= pcm.length; i += 1280) {
      const due = i / 64 + 20
      if (now() < due) await sleep(due - now())
      late = Math.max(late, now() - due)
      if (i === first.length) pipeline.reset()
      frames.push(pcm.subarray(i, i + 1280), (f) => pipeline.feedAudio(f))
    }
    await video
    console.log('max input scheduling delay', late)
    pipeline.stop()
    win.destroy()
    app.quit()
  })
  .catch((e) => {
    console.error(e)
    app.exit(1)
  })
