// Controlled projection on the project's 1440x720 demo, not a user screen capture.
const { BrowserWindow } = require('electron')
const fs = require('node:fs')
const { join } = require('node:path')
const { createHash } = require('node:crypto')
const assert = require('node:assert/strict')
const ts = require('typescript')
const { root } = require('../13-ready/load.cjs')

function defaultBounds(workArea) {
  const source = fs.readFileSync(join(root, 'src/main/OverlayControls.ts'), 'utf8')
  const api = {}
  const screen = { getPrimaryDisplay: () => ({ workArea }) }
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText
  new Function('exports', 'require', js)(api, (name) =>
    name === 'electron' ? { screen } : require(name)
  )
  return api.home()
}

exports.player = async function (voice, manifest) {
  const audioOf = (id) => {
    const r = voice(manifest.findIndex((x) => x.id === id))
    return r.audio.subarray(2560, 2560 + r.end * 16)
  }
  const a = audioOf(1746),
    b = audioOf(1906)
  const split = 2560 + a.length + 900 * 16
  const pcm = new Float32Array(split + 2560 + b.length + 2700 * 16)
  pcm.set(a, 2560)
  pcm.set(b, split + 2560)
  const digest = createHash('sha256').update(pcm).digest('hex')
  assert.equal(digest, '1fcfc0e7b6ea43fae21f19ebd4dfaa0543d81ef09093c6e64fde01dcba2c0980')
  const audio = new Float32Array(pcm.length + 2560)
  audio.set(pcm, 2560)
  const win = new BrowserWindow({
    show: false,
    frame: false,
    width: 720,
    height: 360,
    webPreferences: { sandbox: true }
  })
  try {
    await win.loadFile(join(__dirname, '../13-ready/player.html'))
    const canvas = await win.webContents.executeJavaScript(`(() => {
      const b = document.querySelector('#recording canvas').getBoundingClientRect()
      return [b.x,b.y,b.width,b.height]
    })()`)
    const area = { x: 0, y: 0, width: 1440, height: 720 }
    const overlay = defaultBounds(area)
    assert.equal(overlay.width, 556)
    assert.equal(overlay.height, 122)
    const waveform = canvas.map((n) => n * 2)
    return {
      id: 'player',
      audio,
      end: pcm.length / 16,
      resetSample: split + 2560,
      layout: { area, overlay, waveform, pcmSha256: digest }
    }
  } finally {
    win.destroy()
  }
}
