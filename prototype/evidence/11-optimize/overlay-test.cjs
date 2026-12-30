// Replay recorded caption events through the built Electron preload and renderer.
// No capture process, network or permissions required.
const { app, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const { join } = require('node:path')
const fs = require('node:fs')
const { setTimeout: wait } = require('node:timers/promises')
const out = join(__dirname, '../../../out')

async function check() {
  app.dock?.hide()
  const win = new BrowserWindow({
    show: false,
    frame: false,
    transparent: true,
    width: 1100,
    height: 160,
    webPreferences: {
      preload: join(out, 'preload/overlay.js'),
      contextIsolation: true,
      sandbox: false,
      backgroundThrottling: false
    }
  })
  const wc = win.webContents
  await win.loadFile(join(out, 'renderer/overlay/index.html'))
  const errors = []
  wc.on('console-message', (_event, level, message) => {
    if (level >= 3) errors.push(message)
  })
  const snapshot = () =>
    wc.executeJavaScript(`Array.from(document.querySelectorAll('.caption-item'), el => {
    const b = el.getBoundingClientRect()
    return {
      text: el.querySelector('.caption-translated').textContent,
      final: el.dataset.final === 'true',
      id: Number(el.dataset.segment),
      rect: [b.top,b.bottom,innerHeight,...Array.from(el.children).map(x=>[x.scrollWidth,x.clientWidth])],inside: b.top >= 0 && b.bottom <= innerHeight && b.left >= 0 && b.right <= innerWidth &&
        Array.from(el.children).every(child => child.scrollWidth <= child.clientWidth)
    }
  })`)
  const send = async (event) => {
    wc.send('caption:update', event)
    await wait(85)
    const rows = await snapshot()
    assert.ok(
      rows.every((r) => r.inside),
      JSON.stringify(rows)
    )
    return rows
  }
  assert.equal(await wc.executeJavaScript('typeof window.api.onCaptionUpdate'), 'function')
  await wait(150)
  const rows = fs
    .readFileSync(join(__dirname, 'results/verified-2B.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map(JSON.parse)
  const [draft, final, next] = rows[0].events.filter((e, i) => i === 0 || e.isFinal)
  const third = rows[1].events.find((e) => e.isFinal)
  assert.equal((await send(draft))[0].text, draft.translated)
  assert.equal((await send(final))[0].final, true)
  assert.equal((await send(draft))[0].text, final.translated)
  assert.deepEqual(
    (await send(next)).map((r) => r.id),
    [final.segment, next.segment]
  )
  assert.deepEqual(
    (await send(third)).map((r) => r.id),
    [next.segment, third.segment]
  )
  assert.deepEqual(
    (await send(final)).map((r) => r.id),
    [next.segment, third.segment]
  )
  const long = await send({
    ...third,
    segment: third.segment + 1,
    translated: third.translated.repeat(25),
    original: 'a'.repeat(380)
  })
  assert.equal(long.length, 2)
  assert.ok(long[1].text.startsWith('…') && long[1].text.endsWith(third.translated))
  assert.deepEqual(await send({ reset: true, segment: third.segment + 2 }), [])
  assert.deepEqual(errors, [])
  console.log('PASS Electron IPC, provisional, final, late updates, two rows, wrapped text, reset')
  win.destroy()
}
app
  .whenReady()
  .then(check)
  .then(() => app.exit(0))
  .catch((err) => {
    console.error(err)
    app.exit(1)
  })
