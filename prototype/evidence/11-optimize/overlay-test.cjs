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
  const overlay = controls.attachOverlay(win, prefs)
  const menu = () => overlay.menu(overlay.sourceLanguage === 'ja' ? '日文' : '英文')
  assert.equal(overlay.sourceLanguage, 'en')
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
      start: el.querySelector('.caption-translated').getBoundingClientRect().left,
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
  overlay.setSourceLanguage('ja')
  assert.equal(menu()[0].label, '显示日文原文')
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
  assert.equal(restored.menu('日文')[0].checked, true)
  assert.equal(restored.sourceLanguage, 'ja')
  another.destroy()
  menu()[1].click()
  assert.deepEqual(win.getBounds(), before)
  assert.equal(JSON.parse(fs.readFileSync(prefs)).position, undefined)
  const japanese = 'この電車は東京には行きません'
  const japaneseRows = await send({ segment: third.segment + 1, original: japanese, translated: '这趟列车不去东京。', isFinal: true })
  assert.equal(japaneseRows[0].text, '这趟列车不去东京。')
  assert.equal(await original(), japanese)
  await send({ reset: true, segment: third.segment + 2 })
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
  // An early, short Japanese draft must not consume the reading time for
  // text revealed much later. A new sentence still interrupts the last page.
  const jp = { sourceLanguage: 'ja', segment: id + 2, original: '今夜の討論は', isFinal: false }
  const [short] = await send({ ...jp, translated: '今晚' })
  assert.equal(short.text, '今晚')
  const anchor = Math.round(short.start + 10)
  const initial = win.getBounds()
  await input('mouseMove', anchor, 61)
  await input('mouseDown', anchor, 61)
  await input('mouseMove', anchor - 20, 51)
  await input('mouseUp', anchor, 61)
  assert.equal(win.getBounds().x, initial.x - 20)
  menu()[1].click()
  assert.equal(win.getBounds().x, initial.x)
  await wait(900)
  const revised = await send({ ...jp, translated: full, isFinal: true })
  assert.equal(revised[0].text, long[0].text)
  assert.equal(revised[0].start, short.start)
  await wait(800)
  assert.equal((await snapshot())[0].text, long[0].text)
  await wait(1050)
  assert.equal(long[0].text + (await snapshot())[0].text, full)
  const interrupt = await send({ ...jp, segment: id + 3, translated: '下一场' })
  assert.equal(interrupt[0].text, '下一场')
  // A source-only final follows a different pagination from a draft.
  const changed = { ...jp, segment: id + 4, translated: full }
  await send(changed)
  await wait(2000)
  assert.equal(long[0].text + (await snapshot())[0].text, full)
  const fallback = await send({ ...changed, translated: '', original: full, isFinal: true })
  assert.equal(fallback[0].text, long[0].text)
  // Don't strand the predicate on a page that the next sentence can interrupt.
  menu()[0].click({ checked: true })
  const end = { ...jp, segment: id + 5, original: '彼は最初から本当のことを言っていません。' }
  const [subject] = await send({ ...end, translated: '他始终' })
  const complete = '他从一开始就没有对调查人员说出真相。'
  const [joined] = await send({ ...end, translated: complete, isFinal: true })
  assert.equal(joined.text, complete)
  assert.equal(joined.start, subject.start)
  assert.equal(await original(), end.original)
  const wrapped = await wc.executeJavaScript(`
    Array.from(document.querySelectorAll('.caption-translated > span'),x=>x.textContent)
  `)
  assert.equal(wrapped.length, 2)
  assert.equal(wrapped.join(''), complete)
  assert.ok(wrapped.every(s => s.length <= 13))
  const orphan = '他整个晚上在城里的商店门口一直在等人。'
  const [draftWithTail] = await send({ ...jp, segment: id + 6, translated: orphan })
  assert.equal(draftWithTail.text, orphan)
  assert.equal((await send({ ...jp, segment: id + 7, translated: '新段' }))[0].text, '新段')
  assert.deepEqual(await send({ reset: true, segment: id + 8 }), [])
  assert.equal(ignored.at(-1), true)
  assert.deepEqual(errors, [])
  fs.rmSync(tmp, { recursive: true })
  console.log(
    'PASS Electron caption revisions, single cue, pages, English and Japanese, drag, restore, reset, click-through'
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
