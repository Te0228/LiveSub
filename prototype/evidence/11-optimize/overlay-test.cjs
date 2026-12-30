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
    width: 556,
    height: 122,
    focusable: false,
    acceptFirstMouse: true,
    webPreferences: {
      preload: join(out, 'preload/overlay.js'),
      contextIsolation: true,
      sandbox: false,
      backgroundThrottling: false
    }
  })
  const tmp = fs.mkdtempSync(join(app.getPath('temp'), 'livesub-test-'))
  const prefs = join(tmp, 'prefs.json')
  const ts = require('typescript')
  const controls = {}
  const source = fs.readFileSync(join(__dirname, '../../../src/main/OverlayControls.ts'), 'utf8')
  new Function(
    'exports',
    'require',
    ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
    }).outputText
  )(controls, require)
  const ignored = []
  const toggle = win.setIgnoreMouseEvents.bind(win)
  win.setIgnoreMouseEvents = (value, opts) => {
    ignored.push(value)
    toggle(value, opts)
  }
  const menu = controls.attachOverlay(win, prefs)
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
    [next.segment]
  )
  assert.deepEqual(
    (await send(third)).map((r) => r.id),
    [third.segment]
  )
  assert.deepEqual(
    (await send(final)).map((r) => r.id),
    [third.segment]
  )
  const original = () => wc.executeJavaScript("document.querySelector('.caption-original')?.textContent")
  assert.equal(await original(), undefined)
  menu()[0].click({ checked: true })
  await wait(80)
  assert.equal(await original(), third.original)
  const before = win.getBounds()
  const input = async (type, x, y) => {
    wc.sendInputEvent({
      type,
      x,
      y,
      button: 'left',
      clickCount: 1,
      modifiers: type === 'mouseMove' ? ['leftButtonDown'] : []
    })
    await wait(90)
  }
  await input('mouseMove', 278, 61)
  assert.equal(ignored.at(-1), false)
  await input('mouseDown', 278, 61)
  await input('mouseMove', 236, 22)
  await input('mouseUp', 278, 61)
  const moved = win.getBounds()
  assert.deepEqual(moved, { ...before, x: before.x - 42, y: before.y - 39 })
  const saved = JSON.parse(fs.readFileSync(prefs))
  assert.deepEqual(saved.position, { x: moved.x, y: moved.y })
  assert.equal(saved.english, true)
  const another = new BrowserWindow({ show: false, frame: false })
  const restored = controls.attachOverlay(another, prefs)
  assert.deepEqual(another.getBounds(), moved)
  assert.equal(restored()[0].checked, true)
  another.destroy()
  menu()[1].click()
  assert.deepEqual(win.getBounds(), before)
  assert.equal(JSON.parse(fs.readFileSync(prefs)).position, undefined)
  menu()[0].click({ checked: false })
  const full = '今晚的辩论由委员会主办，九十分钟分为六个环节。'
  const long = await send({ ...third, segment: third.segment + 1, translated: full })
  assert.equal(long.length, 1)
  assert.equal(long[0].text, '今晚的辩论由委员会主办，')
  if (process.env.SNAPSHOT)
    fs.writeFileSync(process.env.SNAPSHOT, (await win.webContents.capturePage()).toPNG())
  await wait(1450)
  assert.equal(long[0].text + (await snapshot())[0].text, full)
  const id = third.segment + 2
  assert.equal(
    (await send({ segment: id, original: 'New words', translated: '', isFinal: false }))[0].id,
    id - 1
  )
  assert.equal(
    (await send({ segment: id, original: 'New words', translated: '', isFinal: true }))[0].text,
    'New words'
  )
  assert.deepEqual(await send({ reset: true, segment: id + 1 }), [])
  assert.equal(ignored.at(-1), true)
  assert.deepEqual(errors, [])
  fs.rmSync(tmp, { recursive: true })
  console.log(
    'PASS Electron caption revisions, single cue, pages, English, drag, restore, reset, click-through'
  )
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
