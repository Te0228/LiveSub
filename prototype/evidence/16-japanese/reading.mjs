// Reuse the same page and prefix timing model as the English scorecard.
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { score, summarize, percent } from '../14-metrics/metrics.mjs'

const reports = process.argv.slice(2).map((file) => {
  const rows = readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse)
  assert.equal(new Set(rows.map((r) => r.profile)).size, 1)
  const ids = rows.map((r) => r.id)
  assert.equal(new Set(ids).size, rows.length)
  const stats = rows.map((r) => {
    assert.ok(r.trace && Number.isInteger(r.framesLate) && r.trace.stopMs >= r.durationMs)
    return score({ ...r, worst: r.maxLateMs }, {})
  })
  const totals = summarize(stats)
  const shortPagePercent = Object.fromEntries(
    [5, 7, 9].map((speed) => [speed, percent(totals.shortPages[speed], totals.pages)])
  )
  return { profile: rows[0].profile, ids, shortPagePercent, ...totals }
})
assert.ok(reports.length)
for (const report of reports) assert.deepEqual(report.ids, reports[0].ids)
console.log(JSON.stringify(reports, null, 2))
