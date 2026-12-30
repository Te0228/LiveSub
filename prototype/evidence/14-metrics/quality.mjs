import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const local = (file) => fileURLToPath(new URL(file, import.meta.url))
const scorerSha256 = createHash('sha256')
  .update(readFileSync(local('quality.py')))
  .digest('hex')
export function finalText(finals) {
  assert.ok(Array.isArray(finals), 'Missing final events. Replay with LIVESUB_TRACE=1')
  const sorted = [...finals].sort(([a], [b]) => a - b)
  const seen = new Set()
  for (const [segment, original, translated] of sorted) {
    assert.ok(Number.isInteger(segment) && !seen.has(segment), 'Duplicate or invalid final segment')
    assert.ok(typeof original === 'string' && typeof translated === 'string')
    seen.add(segment)
  }
  return {
    asr: sorted.map((f) => f[1].trim()).join(' '),
    mt: sorted.map((f) => f[2].trim()).join('')
  }
}

export function inputs(rows, refs) {
  const samples = rows.filter((r) => Number.isInteger(r.id))
  assert.deepEqual(samples.map((r) => r.id).sort(), [1711, 1752, 1783])
  return samples.map((r) => ({
    id: r.id,
    en: refs[r.id].en,
    zh: refs[r.id].zh,
    ...finalText(r.finals)
  }))
}

export function digest(rows) {
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex')
}

export function measure(rows, cache, force = process.env.METRICS_RESCORE === '1') {
  const hash = digest(rows)
  if (force || cache[hash]?.scorerSha256 !== scorerSha256) {
    const paths = ['../10-bench/.venv/bin/python', '../11-optimize/.venv/bin/python'].map(local)
    const python = process.env.METRICS_PYTHON || paths.find((p) => existsSync(p)) || 'python3'
    const stdout = execFileSync(python, ['-B', local('quality.py')], {
      input: JSON.stringify(rows),
      encoding: 'utf8'
    })
    cache[hash] = { scorerSha256, ...JSON.parse(stdout) }
  }
  const data = cache[hash]
  const { S, D, I, N } = data.errors
  assert.ok([S, D, I, N].every((n) => Number.isInteger(n) && n >= 0))
  assert.ok(
    data.n === rows.length && N > 0 && +(((S + D + I) * 100) / N).toFixed(4) === data.werPct
  )
  assert.ok(Number.isFinite(data['chrF++']) && Number.isFinite(data['BLEU-zh']))
  return { inputSha256: hash, ...data }
}

export function cachedScores() {
  const file = local('results/quality.json')
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
}
