import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { score, summarize } from './metrics.mjs'
import { createHash } from 'node:crypto'
import { cachedScores, inputs, measure } from './quality.mjs'

const here = fileURLToPath(new URL('.', import.meta.url))
const { values: opt } = parseArgs({
  options: {
    tag: { type: 'string' },
    json: { type: 'boolean' },
    snapshot: { type: 'boolean' },
    refs: { type: 'string' },
    input: { type: 'string' }
  }
})
const refs = JSON.parse(readFileSync(opt.refs ?? join(here, 'references.json')))
const alignment = opt.refs ? {} : JSON.parse(readFileSync(join(here, 'results/alignment.json')))
const cache = cachedScores()
assert.ok(!(opt.tag && opt.input), 'Specify a replay tag or a trace file, not both')
const models = ['0.8B', '2B']
const readRows = (path) => readFileSync(path, 'utf8').trim().split('\n').map(JSON.parse)
const snapshot = [],
  report = {}
if (opt.tag) assert.match(opt.tag, /^[a-zA-Z0-9_-]+$/)
for (const model of models) {
  const rows = opt.tag
    ? readRows(join(here, 'runs/results', opt.tag + '-' + model + '.jsonl'))
    : readRows(opt.input ?? join(here, 'results/traces.jsonl')).filter((r) => r.model === model)
  assert.deepEqual(
    rows.map((r) => String(r.id)).sort(),
    Object.keys(refs).sort(),
    'Reference IDs must match input exactly, including failures. Check for missing/duplicate recordings.'
  )
  const scored = rows.map(
    ({ id, second, trace, framesLate, worst, end, layout, finals, audioHash }) => {
      const row = { model, id, second, trace, framesLate, worst, end, layout }
      if (Number.isInteger(id) && finals) row.finals = finals
      const aligned = alignment[id]
      if (aligned) {
        const sha = opt.tag
          ? createHash('sha256')
              .update(readFileSync(join(here, '../11-optimize/data', id + '.wav')))
              .digest('hex')
          : audioHash
        assert.ok(
          sha === aligned.sha256 && second === aligned.secondMs,
          'Timing fixture changed. Re-align before scoring.'
        )
        row.audioHash = sha
      }
      snapshot.push(row)
      const rule = aligned ? { ...refs[id], evidenceMs: { detail: aligned.endMs } } : refs[id]
      const sample = score(row, rule)
      if (!opt.refs && sample.full) {
        // Synthetic fixtures have exactly 180 ms of inserted silence, not a
        // forced alignment. Keep this separate from semantic evidence latency.
        sample.sentenceEndLagMs =
          sample.full.at === null ? null : +(sample.full.at - (second - 180)).toFixed(3)
      }
      return sample
    }
  )
  const groups = {}
  for (const [key, predicate] of [
    ['recordings', (r) => !r.detail && r.id !== 'player'],
    ['pairs', (r) => r.detail]
  ]) {
    const selected = scored.filter(predicate)
    if (selected.length) groups[key] = summarize(selected)
  }
  const quality = opt.refs || opt.snapshot ? undefined : measure(inputs(rows, refs), cache)
  report[model] = { groups, rows: scored, quality }
}
if (opt.snapshot) {
  for (const r of snapshot) console.log(JSON.stringify(r))
} else if (opt.json) {
  console.log(JSON.stringify(report, null, 2))
} else {
  console.log('隐藏浮窗 DOM 回放 · 时间单位为毫秒 · 阅读估算依次为每秒 5、7、9 字')
  const rates = (counts) => Object.values(counts).join(' / ')
  for (const [model, { groups, rows, quality }] of Object.entries(report)) {
    console.log('\nQwen3.5-' + model)
    if (quality)
      console.log(
        'FLEURS 定稿',
        quality.n,
        '条，WER',
        quality.werPct + '%，chrF++',
        quality['chrF++'],
        '，BLEU-zh',
        quality['BLEU-zh']
      )
    for (const [name, g] of Object.entries(groups)) {
      const p = g.pairs
      console.log(
        name === 'pairs' ? '双句' : '录音',
        g.clips,
        '条，空白',
        g.emptyClips,
        '条，每百字回删',
        g.erasedPer100 ?? '未测',
        '，前缀位移',
        g.prefixShifts ?? '未测',
        '次，输入最迟',
        g.worstFeedMs
      )
      console.log(
        '  共',
        g.pages,
        '页，预计读不完',
        rates(g.shortPages),
        '页，占比',
        rates(
          Object.values(g.shortPages).map((n) =>
            g.pages ? ((100 * n) / g.pages).toFixed(1) + '%' : '未测'
          )
        )
      )
      console.log(
        '  每秒新增',
        g.addedPerSecond ?? '未测',
        '字，每秒改写',
        g.removedPerSecond ?? '未测',
        '字，每秒 7 字时阅读缺口均值 / P95',
        g.readingGapMs[7].mean ?? '未测',
        '/',
        g.readingGapMs[7].p95 ?? '未测',
        '毫秒'
      )
      if (g.anchors) console.log('  词组命中', g.anchors.hits, '/', g.anchors.total, '，仅用于筛查')
      if (p) {
        console.log(
          '  下一句前上屏（基本意思 / 关键细节 / 完整限定）',
          [p.base.beforeNext, p.detail.beforeNext, p.full.beforeNext].join(' / '),
          '，共',
          p.n,
          '句'
        )
        console.log(
          '  下一句前预计读完关键细节且无规则冲突',
          rates(p.detail.readableBeforeNext),
          '句'
        )
        console.log(
          '  冲突样本',
          p.detail.alertClips,
          '条，关键细节词尾延迟',
          p.detail.lag ?? '未标注'
        )
        console.log('  每句平均迟到（毫秒）', p.detail.meanLateMs ?? '未测')
        if (!opt.refs)
          console.log(
            '  合成音频句尾到完整命中',
            rows.filter((r) => r.full).map((r) => r.sentenceEndLagMs)
          )
      }
    }
    for (const r of rows) {
      if (refs[r.id].review)
        console.log(
          '  指定错句可见时长',
          r.id,
          r.pages ? r.review.reduce((n, f) => n + f.to - f.from, 0).toFixed(1) + ' 毫秒' : '未测'
        )
      for (const f of r.review) console.log('  待复核', r.id, f.from, '至', f.to, f.text)
      if (r.overlap) console.log('  区域相交时长占比', r.id, r.overlap.riskPct + '%')
      if (r.movedUp) console.log('  浮窗上移 122 像素的几何对照', r.movedUp.riskPct + '%')
    }
    console.log('  全部样本最大输入迟到', Math.max(...rows.map((r) => r.worstFeedMs)), '毫秒')
    if (rows.some((r) => r.framesLate > 0))
      console.log('  有音频输入迟到超过 20 毫秒，比较延迟前请核对负载。')
  }
  console.log('\n本报告没有测量真人理解、舒适度和实际遮挡。')
}
