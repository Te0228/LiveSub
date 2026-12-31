const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const ts = require('typescript')
const { load } = require('../prototype/evidence/13-ready/load.cjs')
const pagination = load('../renderer/overlay/pages')

const source = readFileSync(join(__dirname, '../src/renderer/overlay/Overlay.tsx'), 'utf8')
const { outputText } = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
    jsx: ts.JsxEmit.ReactJSX
  }
})

// Exercise the actual event handler and page timer. A separate commit() lets a
// newer event replace a pending render before React runs its layout effect.
function overlay() {
  let update, timer, layout, mount, cursor
  let mounted = false
  const slots = []
  const noop = () => {}
  const hooks = {
    useRef: (initial) => (slots[cursor++] ??= { current: initial }),
    useState(initial) {
      const state = hooks.useRef(initial)
      return [state.current, (value) => { state.current = value }]
    },
    useLayoutEffect: (fn) => { layout = fn },
    useEffect: (fn) => { mount = fn }
  }
  const window = {
    api: { onCaptionUpdate: (fn) => { update = fn }, onEnglish: noop, control: noop },
    addEventListener: noop,
    setTimeout: (fn) => (timer = fn),
    clearTimeout: () => { timer = undefined }
  }
  const deps = {
    react: hooks, 'react/jsx-runtime': require('react/jsx-runtime'),
    './pages': pagination, './overlay.css': {}
  }
  const exports = {}
  new Function('require', 'exports', 'window', outputText)((id) => deps[id], exports, window)
  function commit() {
    cursor = 0
    const tree = exports.default()
    layout()
    if (!mounted) {
      mount()
      mounted = true
    }
    const row = tree?.props.children.props
    if (row) return [row['data-segment'], row['data-page'], row.children[0].props.children]
  }
  commit()
  return {
    send(translated, isFinal = false, segment = 1) {
      update({ segment, sourceLanguage: 'ja', translated, original: '日本語', isFinal })
    },
    commit,
    next() {
      timer()
      return commit()
    },
    elapse: () => timer(),
    timer: () => timer
  }
}

test('fullmodal14 0.8B: an earlier draft changed page 0 while page 1 was on screen', () => {
  const ui = overlay()
  ui.send('若实地体验，请尽早抵达，演奏将随之开始。')
  ui.commit()
  assert.equal(ui.next()[1], 1)
  const final = '若要在实地体验，必须确保营地能尽早到达，以便演奏时声音清晰。'
  ui.send(final)
  assert.deepEqual(ui.commit(), [1, 1, '必须确保营地能尽早到达，'])
  ui.send(final.replace('演奏时', '演奏'))
  ui.commit()
  ui.send(final, true)
  assert.deepEqual(ui.commit(), [1, 0, '若要在实地体验，'])
  assert.deepEqual(ui.next(), [1, 1, '必须确保营地能尽早到达，'])
  assert.deepEqual(ui.next(), [1, 2, '以便演奏时声音清晰。'])
})

test('names-whole12 2B: a final rewrite on page 2 restarts at its first correction', () => {
  const ui = overlay()
  ui.send('第一，这是以法律理由为借口而轻慢的行为。第二，')
  ui.commit()
  ui.next()
  ui.send('第一，以法律理由为借口，我们表现得如此傲慢。第二，我们假装在倾听我们的谈话。')
  ui.commit()
  assert.equal(ui.next()[1], 2)
  ui.send('二是说这是法律上的理由，二是假装在倾听我们谈话，二是删除了艺术品的作品。', true)
  assert.deepEqual(ui.commit(), [1, 0, '二是说这是法律上的理由，'])
})

const first = '本周的会议安排已经确认，'
const last = '请大家提前到场签到。'
const draft = first + '本次会议需要提前预约，' + last

test('append keeps the current page and duplicate updates do not restart timers', () => {
  const ui = overlay()
  ui.send(draft)
  ui.commit()
  ui.next()
  const original = ui.timer()
  ui.send(draft)
  assert.equal(ui.timer(), original)
  const final = draft + '联系电话将在稍后公布。'
  ui.send(final, true)
  assert.deepEqual(ui.commit(), [1, 1, '本次会议需要提前预约，'])
  const pending = ui.timer()
  ui.send(final, true)
  assert.equal(ui.timer(), pending)
  assert.deepEqual(ui.next(), [1, 2, last])
  assert.deepEqual(ui.next(), [1, 3, '联系电话将在稍后公布。'])
})

test('a pending draft page does not count as displayed until its layout effect runs', () => {
  const ui = overlay()
  ui.send(draft)
  ui.commit()
  ui.elapse()
  ui.elapse()
  ui.send(draft, true)
  assert.deepEqual(ui.commit(), [1, 1, '本次会议需要提前预约，'])
})

test('deleting a clause suffix while on a later page cannot hide the correction', () => {
  const ui = overlay()
  const tail = '后续安排将会尽快通知，' + last
  ui.send(first + '参会名单已经确认无误，' + tail)
  ui.commit()
  assert.deepEqual(ui.next(), [1, 1, '参会名单已经确认无误，'])
  assert.equal(ui.next()[1], 2)
  const final = first + '参会名单已经确认，' + tail
  ui.send(final)
  assert.equal(ui.commit()[1], 2)
  ui.send(final, true)
  assert.deepEqual(ui.commit(), [1, 1, '参会名单已经确认，'])
})

test('changing only the next page does not rewind the preceding page', () => {
  const ui = overlay()
  ui.send(draft)
  ui.commit()
  ui.next()
  ui.next()
  ui.send(draft.replace(last, '无需提前到场签到。'), true)
  assert.deepEqual(ui.commit(), [1, 2, '无需提前到场签到。'])
})

test('pure reflow and punctuation changes do not replay already displayed words', () => {
  const displayed = ['本次会议，', '需要提前预约。', '请提前到场。']
  const reflowed = ['本次会议需要', '提前预约，', '请提前到场签到。']
  assert.equal(pagination.correctedCaptionPage(2, reflowed, displayed), 2)
  assert.equal(pagination.correctedCaptionPage(2, reflowed, displayed.slice(0, 1)), 0)
})

for (const [before, after, tail = last] of [
  ['本次会议需要提前预约，', '本次会议不需要提前预约，'],
  ['预计到场人数为30人，', '预计到场人数为300人，'],
  ['预计每人收费30元，', '预计每人收费3.0元，'],
  [
    '组织方预计今年到场人数将达到300',
    '组织方预计今年到场人数将达到30',
    '名代表明天上午进场，' + last
  ]
]) {
  test('only replay the changed middle page for ' + after, () => {
    const ui = overlay()
    ui.send(first + before + tail)
    ui.commit()
    assert.deepEqual(ui.next(), [1, 1, before])
    assert.equal(ui.next()[1], 2)
    ui.send(first + after + tail, true)
    assert.deepEqual(ui.commit(), [1, 1, after])
  })
}

test('a new segment immediately supersedes a correction and rejects a late old final', () => {
  const ui = overlay()
  ui.send(draft)
  ui.commit()
  ui.next()
  ui.send(draft.replace('已经确认', '仍在讨论'), true)
  assert.equal(ui.commit()[1], 0)
  ui.send('下一段。', false, 2)
  assert.deepEqual(ui.commit(), [2, 0, '下一段。'])
  ui.send(draft, true, 1)
  assert.deepEqual(ui.commit(), [2, 0, '下一段。'])
  assert.equal(ui.next(), undefined)
})
