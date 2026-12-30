const test = require('node:test')
const assert = require('node:assert/strict')
const { setImmediate: tick } = require('node:timers/promises')
const { load } = require('./load.cjs')
const { PcmFrames } = load('asr/PcmFrames')
const { StreamingAudio } = load('asr/StreamingAudio')
const { CaptionPipeline, draftPrefix } = load('pipeline/CaptionPipeline')
test('split unaligned PCM reassembles without losing a sample', () => {
  const input = Float32Array.from({ length: 320 * 17 }, (_, i) => Math.sin(i))
  const buf = new Uint8Array(input.buffer),
    frames = new PcmFrames(),
    out = []
  for (let i = 0; i < buf.length; i += 997) frames.push(buf.subarray(i, i + 997), (f) => out.push(f))
  assert.equal(out.length, 17)
  assert.deepEqual(
    out.flatMap((f) => [...f]),
    [...input]
  )
})
test('gain is local, finite, bounded and resettable', () => {
  const audio = new StreamingAudio()
  const f = (x) => new Float32Array(320).fill(x)
  assert.ok(Math.abs(audio.process(f(0.001)).pcm[0] - 0.064) < 1e-6)
  assert.ok(Math.abs(audio.process(f(1)).pcm[0] - 0.7) < 1e-6)
  assert.ok(audio.process(f(0.001)).pcm[0] < 0.001)
  for (let i = 0; i < 7; i++) audio.process(f(0))
  assert.equal(audio.process(f(NaN)).quietMs, 160)
  audio.reset()
  assert.ok(Math.abs(audio.process(f(0.001)).pcm[0] - 0.064) < 1e-6)
})
test('avoid partial words, unsupported negation and incomplete amounts', () => {
  for (const s of [
    'We did',
    'We did not',
    'We did not app',
    'The ocean is get',
    'They must not',
    'It rose by fif',
    'It rose by fifteen',
    'They sold over 20'
  ])
    assert.equal(draftPrefix(s), '', s)
  assert.equal(draftPrefix('We did not approve the new'), 'We did not approve')
  assert.equal(draftPrefix('Our sales increased by'), 'Our sales increased')
  assert.equal(
    draftPrefix('Our sales increased by fifteen percent'),
    'Our sales increased by fifteen percent'
  )
})
function fake() {
  const calls = [],
    events = []
  const translator = {
    translate: (s, cb, signal) => new Promise((resolve, reject) => calls.push({ s, signal, resolve, reject }))
  }
  const p = new CaptionPipeline({ translator, llamaUrl: 'http://127.0.0.1' })
  p.on('caption', (e) => events.push(e))
  return {
    p,
    calls,
    events,
    partial: (s) => p.recognizer.emit('partial', s),
    final: (s) => p.recognizer.emit('final', s)
  }
}
test('replace queued drafts, leave every final, publish in source order', async () => {
  const { calls, events, partial, final } = fake()
  partial('They have started')
  partial('They have started selling')
  partial('They have started selling clothes')
  assert.equal(calls.length, 1)
  final('They have started selling clothes today')
  assert.ok(calls[0].signal.aborted)
  calls[0].resolve('过期')
  await tick()
  assert.equal(calls[1].s, 'They have started selling clothes today')
  partial('The service started')
  final('The service started again')
  calls[1].resolve('今天开始卖衣服')
  await tick()
  assert.equal(calls[2].s, 'The service started again')
  calls[2].resolve('服务已恢复')
  await tick()
  assert.deepEqual(
    events.filter((x) => x.isFinal).map((x) => x.translated),
    ['今天开始卖衣服', '服务已恢复']
  )
  assert.equal(
    events.some((x) => x.translated === '过期'),
    false
  )
})
test('reset invalidates callbacks, including failures after restart', async () => {
  const { p, calls, events, final } = fake()
  final('First session')
  p.reset()
  final('Second session')
  calls[0].reject(Error('stale'))
  calls[1].resolve('第二次')
  await tick()
  assert.deepEqual(
    events.filter((e) => e.isFinal).map((e) => e.translated),
    ['第二次']
  )
})
test('pending or finished identical draft is not translated twice', async () => {
  for (const before of [false, true]) {
    const { calls, events, partial, final } = fake()
    partial('The conference started at')
    if (before) final('The conference started')
    calls[0].resolve('会议开始了')
    await tick()
    if (!before) final('The conference started')
    await tick()
    assert.equal(calls.length, 1)
    assert.equal(events.at(-1).translated, '会议开始了')
    assert.ok(events.at(-1).isFinal)
  }
})
test('ASR rewrite discards the old hypothesis and failure keeps the source', async () => {
  const { calls, events, partial, final } = fake()
  partial('We have approved the')
  partial('We have never approved')
  calls[0].resolve('不应出现')
  await tick()
  final('We have never approved')
  calls[1].reject(Error('offline'))
  await tick()
  assert.ok(!events.some((e) => e.translated === '不应出现'))
  assert.equal(events.at(-1).original, 'We have never approved')
  assert.equal(events.at(-1).translated, '')
  assert.ok(events.at(-1).isFinal)
})

test('two compatible cuts can start a draft, a revision cancels it', async () => {
  const { p, partial, calls, events } = fake()
  const hypotheses = ['We did not approve', 'We did not approve the']
  p.recognizer.preview = function* () {
    return hypotheses.shift()
  }
  partial('We did not')
  for (let i = 0; i < 16; i++) p.feedAudio(new Float32Array(320).fill(0.1))
  assert.equal(hypotheses.length, 1)
  assert.equal(calls.length, 0)
  for (let i = 0; i < 5; i++) p.feedAudio(new Float32Array(320).fill(0.1))
  assert.equal(calls[0].s, 'We did not approve')
  partial('We did not agree')
  calls[0].resolve('错误草稿')
  await tick()
  assert.ok(!events.some((e) => e.translated === '错误草稿'))
  p.stop()
})

test('disagreeing prefix probes never produce a draft', () => {
  const { p, partial, calls } = fake()
  const hypotheses = Array.from({ length: 15 }, (_, i) => (i % 2 ? 'We did not approve' : 'We did not agree'))
  p.recognizer.preview = function* () {
    return hypotheses.shift()
  }
  partial('We did not')
  for (let i = 0; i < 120; i++) p.feedAudio(new Float32Array(320).fill(0.1))
  assert.equal(calls.length, 0)
  assert.equal(hypotheses.length, 0)
  p.stop()
})

test('a partial word is held until ASR supplies its right boundary', async () => {
  const { p, partial, calls } = fake()
  partial('Popular sports include foot')
  partial('Popular sports include football')
  assert.deepEqual(
    calls.map((c) => c.s),
    ['Popular sports']
  )
  calls[0].resolve('热门运动')
  await tick()
  partial('Popular sports include football bask')
  assert.equal(calls[1].s, 'Popular sports include football')
  p.stop()
})

test('short captions can grow and be revised, without splitting the final translation', async () => {
  const { partial, final, calls, events } = fake()
  partial('Our sales i')
  assert.equal(calls[0].s, 'Our sales')
  calls[0].resolve('我们的销售额')
  await tick()
  partial('Our sales increased by')
  assert.equal(calls[1].s, 'Our sales increased')
  calls[1].resolve('销售额增长了')
  await tick()
  partial('Our sales increased by fifteen per')
  assert.equal(calls.length, 2)
  const complete = 'Our sales increased by fifteen percent last year and we expect slower growth this year'
  final(complete)
  assert.equal(calls[2].s, complete)
  calls[2].resolve('去年销售额增长了15%，今年预计增长放缓。')
  await tick()
  assert.equal(new Set(events.map((e) => e.segment)).size, 1)
  assert.equal(events.at(-1).original, complete)
  assert.ok(events.at(-1).isFinal)
})

test('hold open negations, future tense and numbers until the next content word', () => {
  const { leadingPhrase } = load('pipeline/Phrases')
  for (const s of [
    'We did not',
    'We never',
    'I cannot',
    'This is not going',
    'They are going',
    'It may also',
    'Sales rose by fifteen',
    'The next',
    'The most readily',
    'A price of 20',
    'The first fif'
  ]) {
    assert.equal(leadingPhrase(s), '', s)
    assert.equal(draftPrefix(s), '', s)
  }
  assert.equal(leadingPhrase('Field', 'trips'), '')
  assert.equal(leadingPhrase('Field trips', 'are'), 'Field trips')
})

test('a model clarification cannot masquerade as speech, and the final still arrives', async () => {
  const { partial, final, calls, events } = fake()
  partial('The village i')
  calls[0].resolve('无法提供该信息。')
  await tick()
  assert.equal(
    events.some((e) => e.translated),
    false
  )
  final('The village is near a lake')
  calls[1].resolve('村庄靠近湖泊。')
  await tick()
  assert.equal(events.at(-1).translated, '村庄靠近湖泊。')
})
