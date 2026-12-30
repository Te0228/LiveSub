import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { timeline, match, overlap, score, summarize, playerOverlap } from './metrics.mjs'
import { meanLateMs, values } from './scorecard.mjs'
import { finalText, measure, digest, cachedScores } from './quality.mjs'

test('an early appearance cannot offset a late one and missing timing cannot improve the mean', () => {
  const row = (marginMs) => ({ detail: { marginMs } })
  assert.equal(meanLateMs([row(-150), row(900), row(0), {}]), 50)
  assert.equal(meanLateMs([row(-150), row(null)]), null)
  assert.equal(meanLateMs([{}]), null)
})

test('both fixed replays report 13 engineering and 3 corpus metrics and keep sample counts separate', () => {
  for (const path of ['./results/summary.json', './results/repeat.json']) {
    const runs = JSON.parse(readFileSync(new URL(path, import.meta.url)))
    for (const run of Object.values(runs)) {
      assert.equal(run.quality.n, 3)
      assert.equal(run.groups.recordings.clips, 3)
      assert.equal(run.groups.pairs.clips, 3)
      assert.equal(run.groups.pairs.pairs.detail.lag.labeled, 3)
      assert.equal(run.rows.length, 7)
      const output = values(run)
      assert.equal(output.length, 16)
      assert.ok(output.every((v) => !/未测|NaN|undefined/.test(v)))
      assert.equal(output[13], run.quality.werPct.toFixed(2) + '%')
      assert.equal(output[14], run.quality['chrF++'].toFixed(2))
      assert.equal(output[15], run.quality['BLEU-zh'].toFixed(2))
    }
  }
})

test('missing timing and geometry never turn into zero errors or zero delay', () => {
  const first = JSON.parse(readFileSync(new URL('./results/summary.json', import.meta.url)))
  first['0.8B'].groups.pairs.pairs.detail.lag = null
  first['0.8B'].rows.find((r) => r.id === 'player').overlap = null
  first['0.8B'].rows.filter((r) => r.detail).forEach((r) => (r.detail.readable[7] = false))
  first['0.8B'].groups.pairs.pairs.detail.readableBeforeNext[7] = 0
  const cols = values(first['0.8B'])
  assert.equal(cols[0], '0.0% (0/3)')
  assert.equal(cols[7], '未测')
  assert.equal(cols[8], '未测')
})

test('Chinese finals concatenate in segment order, independent of drafts and missing translations', () => {
  assert.deepEqual(
    finalText([
      [4, 'late', '迟'],
      [1, 'first', '先'],
      [3, 'empty', '']
    ]),
    { asr: 'first empty late', mt: '先迟' }
  )
  assert.deepEqual(finalText([]), { asr: '', mt: '' })
  assert.throws(() =>
    finalText([
      [1, 'one', '一'],
      [1, 'one', '一']
    ])
  )
  assert.throws(() => finalText(undefined))
})

test('the score cache is bound to references, ASR and translations and checks error counts', () => {
  const rows = [{ id: 1, en: 'x', zh: '甲', asr: 'x', mt: '甲' }]
  for (const field of ['asr', 'mt', 'en', 'zh']) {
    assert.notEqual(digest(rows), digest([{ ...rows[0], [field]: 'changed' }]))
  }
  const [cached] = Object.values(cachedScores())
  const q = {
    ...cached,
    n: 1,
    errors: { S: 1, D: 0, I: 0, N: 1 },
    werPct: 0,
    'chrF++': 0,
    'BLEU-zh': 0
  }
  assert.throws(() => measure(rows, { [digest(rows)]: q }, false), assert.AssertionError)
  q.werPct = 100
  assert.equal(measure(rows, { [digest(rows)]: q }, false).werPct, 100)
})

test('player maps global waveform to window coordinates and clamps to playback duration', () => {
  const layout = {
    overlay: { x: 442, y: 530, width: 556, height: 122 },
    waveform: [68, 514, 1304, 104]
  }
  const spans = [{ t: 17000, next: 19000, box: [100, 35, 260, 51] }]
  assert.equal(playerOverlap(spans, layout, 17740).intersectionMs, 740)
  assert.equal(playerOverlap(spans, layout, 17740, -122).riskPct, 0)
  assert.equal(playerOverlap([], layout, 17740), null)
  assert.equal(playerOverlap([{ ...spans[0], box: null }], layout, 17740), null)
})

const show = (t, text, page = '1/0', extras = {}) => ({ t, page, text, ...extras })
const clear = (t) => show(t, '', null)

test('inserting a prefix shifts the suffix without replacing its characters', () => {
  const r = timeline([clear(-1), show(0, '销售增长'), show(500, '去年销售增长'), clear(1000)])
  assert.equal(r.added, 6)
  assert.equal(r.removed, 0)
  assert.equal(r.erased, 4)
  assert.equal(r.visibleMs, 1000)
  assert.equal(r.pages[0].gapMs[5], 700)
})

test('time-weighted edit rates exclude blank intervals, identical carry and normal page turns', () => {
  const frames = [
    clear(-1),
    show(0, '甲乙乙'),
    show(200, '甲乙丙'),
    show(300, '甲乙丙', '1/1'),
    clear(500),
    show(1500, '丁', '2/0'),
    clear(2000)
  ]
  const r = timeline(frames)
  assert.equal(r.visibleMs, 1000)
  assert.equal(r.added, 5)
  assert.equal(r.removed, 1)
  const other = timeline([clear(-1), show(0, '甲丙乙'), show(300, '甲乙'), clear(500)])
  assert.equal(other.added, 3)
  assert.equal(other.removed, 1)
})
const clip = (...frames) => ({
  trace: { frames: [clear(-1), ...frames], maxGapMs: 17, syncRttMs: 0.1 },
  second: 1000,
  framesLate: 0,
  worst: 0
})
const ref = {
  base: [['销售'], ['增长']],
  detail: [['15%', '百分之十五']],
  qualifiers: [['去年']],
  alerts: ['下降', '5%'],
  evidenceMs: { detail: 500 }
}

test('reading gaps include zeroes, rates use total visible time and empty clips are unmeasured', () => {
  const s = summarize([
    score(clip(show(0, '甲乙'), clear(200)), ref),
    score(clip(show(0, '丙'), clear(1800)), ref)
  ])
  assert.equal(s.addedPerSecond, 1.5)
  assert.equal(s.removedPerSecond, 0)
  assert.deepEqual(s.readingGapMs[5], { mean: 100, p95: 200 })
  const empty = summarize([score(clip(clear(1000)), ref)])
  assert.equal(empty.addedPerSecond, null)
  assert.equal(empty.removedPerSecond, null)
  assert.deepEqual(empty.readingGapMs[7], { mean: null, p95: null })
})

test('a detectable flash or a withdrawn claim is not stable', () => {
  const a = score(clip(show(10, '销售增长15%'), clear(27)), ref)
  const b = score(clip(show(10, '销售增长15%'), show(600, '销售'), clear(1600)), ref)
  assert.equal(a.detail.at, null)
  assert.equal(b.detail.at, null)
  assert.equal(b.detail.onTime, false)
})

test('a hit 10 ms before the next sentence is on time but unreadable', () => {
  const r = score(clip(show(990, '去年销售增长15％'), clear(4000)), ref)
  assert.equal(r.full.onTime, true)
  assert.equal(r.detail.lagMs, 490)
  assert.equal(r.detail.alertMs, 0)
  assert.deepEqual(r.detail.readable, { 5: false, 7: false, 9: false })
  assert.equal(r.detail.marginMs, 10)
})

test('a prefix is free on append, but revisions consume time and erase suffixes', () => {
  const r = timeline([
    clear(-1),
    show(0, '销量'),
    show(500, '销量增加'),
    show(1000, '销量减少'),
    clear(3000)
  ])
  assert.equal(r.erased, 2)
  assert.deepEqual(r.spans.at(-1).finish[5], [200, 400, 1200, 1400])
  assert.equal(r.pages.length, 1)
})

test('normal page turns and clearing are free, a prefix movement is counted only on the same page', () => {
  const g = (x) => ({ origin: [x, 0] })
  const r = timeline([
    clear(-1),
    show(0, '猫', '1/0', g(7)),
    show(100, '猫狗', '1/0', g(3)),
    show(310, '你好', '1/1', g(9)),
    clear(850)
  ])
  assert.equal(r.erased, 0)
  assert.equal(r.shifts, 1)
  assert.equal(r.pages.length, 2)
  assert.equal(r.pages[0].short[5], true)
  assert.equal(r.pages[0].short[9], false)
})

test('an earlier completed page remains matched if another page repeats then drops the word', () => {
  const r = score(
    clip(
      show(0, '销售增长15%'),
      show(700, '销售增长15%', '1/1'),
      show(900, '今年', '1/1'),
      clear(2000)
    ),
    ref
  )
  assert.equal(r.detail.at, 0)
  assert.equal(r.detail.readable[9], true)
  assert.equal(r.detail.readable[7], false)
  const repeated = score(
    clip(
      show(0, '销售增长15%'),
      show(700, '销售增长15%', '2/0'),
      show(900, '今年', '2/0'),
      clear(2000)
    ),
    ref
  )
  assert.equal(repeated.detail.readable[9], false)
})

test('a correction times from the corrected occurrence and never erases a brief error', () => {
  const r = score(
    clip(
      show(0, '销售增长15%'),
      show(200, '销售下降5%'),
      show(215, '去年销售增长15%'),
      clear(2200)
    ),
    ref
  )
  assert.equal(r.detail.at, 215)
  assert.equal(r.detail.alertMs, 15)
  assert.equal(r.detail.lagMs, -285)
  assert.equal(r.detail.readable[9], false)
})

test('a missing translation remains in all fixed denominators, and an undefined rate is null', () => {
  const missing = score(clip(clear(2000)), ref)
  const ok = score(clip(show(0, '去年销售增长15%'), clear(2000)), ref)
  const totals = summarize([missing, ok])
  assert.equal(totals.pairs.n, 2)
  assert.equal(totals.pairs.detail.beforeNext, 1)
  assert.deepEqual(totals.pairs.detail.lag, { labeled: 2, n: 1, within500: 1, p50: 0, p95: 0 })
  assert.equal(totals.pairs.full.lag, null)
  assert.equal(summarize([missing]).erasedPer100, null)
  assert.equal(totals.emptyClips, 1)
})

test('unicode graphemes, whitespace and Arabic numeral boundaries', () => {
  const r = timeline([clear(-1), show(0, '👨‍👩‍👧‍👦 １１５％'), clear(1600)])
  assert.equal(r.pages[0].length, 5)
  assert.equal(match(r.spans, [['15%']]).at, null)
  assert.equal(match(r.spans, [['115%']]).at, 0)
})

test('normal clearance retains a hit, including a continuous match across two short frames', () => {
  const r = score(
    clip(
      show(0, '销售增长15%'),
      show(70, '销售增长15%', '1/1'),
      clear(140),
      show(165, '其他', '2/0'),
      clear(500)
    ),
    ref
  )
  assert.equal(r.detail.at, 0)
  assert.equal(r.detail.readable[9], false)
})

test('intersection uses time union, edge touching is free, missing coordinates stay unknown', () => {
  const spans = timeline([
    clear(-1),
    show(100, '内容', '1/0', { box: [1, 1, 10, 10] }),
    clear(400)
  ]).spans
  const roi = [
    { start: 0, end: 300, box: [0, 0, 6, 6] },
    { start: 200, end: 500, box: [2, 2, 2, 2] }
  ]
  assert.deepEqual(overlap(spans, roi), { intersectionMs: 300, regionMs: 500, riskPct: 60 })
  assert.equal(overlap(spans, [{ start: 0, end: 300, box: [11, 1, 10, 10] }]).riskPct, 0)
  assert.equal(overlap(spans, []), null)
  assert.equal(overlap([{ t: 100, next: 400 }], roi), null)
})

test('reject unordered, truncated or ambiguous frames', () => {
  assert.throws(() => timeline([clear(-1), show(100, '甲')]))
  assert.throws(() => timeline([clear(-1), show(100, '甲'), clear(90)]))
  assert.throws(() => timeline([clear(-1), show(100, '甲', null), clear(200)]))
})

test('reference detail sensitivity independently reproduces historical two-sentence checks', () => {
  const json = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url)))
  const past = json('../13-ready/results/pairs.json'),
    refs = json('./references.json')
  for (const [model, label, expected] of [
    ['0.8B', 'current', [3, 1, 0]],
    ['2B', 'current', [1, 0, 0]],
    ['2B', 'confirm', [3, 1, 0]]
  ]) {
    // Historical DOM samples did not capture clears. Only check first-page
    // phrase presence before the deadline, never infer dwell time from these.
    const scores = past[model][label].map((row) => {
      const stop = row.cues.findIndex((c) => c.final)
      const first = row.cues.slice(0, stop + 1).filter((c) => c.ms < row.second_start)
      const rr = clip(...first.map((c) => show(c.ms, c.text)), clear(row.second_start))
      const r = refs[row.id]
      return [r.base, [...r.base, ...r.detail], [...r.base, ...r.detail, ...r.qualifiers]].map(
        (groups) => match(timeline(rr.trace.frames).spans, groups, r.alerts, 0).at !== null
      )
    })
    assert.deepEqual(
      [0, 1, 2].map((i) => scores.filter((row) => row[i]).length),
      expected
    )
  }
})
