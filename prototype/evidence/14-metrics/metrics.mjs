// Time in ms from PCM sample zero. Frame i holds on [t[i], t[i+1]).
import assert from 'node:assert/strict'

const breaker = new Intl.Segmenter('zh', { granularity: 'grapheme' })
const chars = (s) => Array.from(breaker.segment(s), (x) => x.segment).filter((c) => c.trim())
const speeds = [5, 7, 9]
const bySpeed = (fn) => Object.fromEntries(speeds.map((v) => [v, fn(v)]))
const clean = (s) => s.normalize('NFKC').replace(/\s+/gu, '')
const q = (xs, p) =>
  xs.length ? [...xs].sort((a, b) => a - b)[Math.ceil(xs.length * p) - 1] : null
export const percent = (a, b) => (b ? +((100 * a) / b).toFixed(2) : null)

// Measure literal edits separately from the conservative prefix-based reading model.
// Keep all characters still present in order, including a suffix shifted by an insertion.
function retainedLength(before, after) {
  const lengths = new Uint32Array(after.length + 1)
  for (const c of before) {
    let diagonal = 0
    for (let i = 1; i <= after.length; i++) {
      const above = lengths[i]
      lengths[i] = c === after[i - 1] ? diagonal + 1 : Math.max(above, lengths[i - 1])
      diagonal = above
    }
  }
  return lengths[after.length]
}

export function timeline(frames) {
  assert.ok(
    frames.length && frames[0].page === null && frames.at(-1).page === null,
    'Expected a trace bounded by clear states'
  )
  const spans = [],
    pages = []
  let prev,
    erased = 0,
    added = 0,
    removed = 0,
    visibleMs = 0,
    shifts = 0,
    geometry = true
  for (const [i, f] of frames.entries()) {
    assert.ok(Number.isFinite(f.t) && (!i || f.t > frames[i - 1].t), 'Timestamps out of order')
    if (f.page === null) {
      assert.equal(f.text, '')
      prev = undefined
      continue
    }
    assert.ok(typeof f.page === 'string' && f.page && f.text.trim())
    const letters = chars(f.text)
    const next = frames[i + 1].t
    const same = prev?.page === f.page
    let prefix = 0
    if (same) {
      while (prefix < letters.length && letters[prefix] === prev.letters[prefix]) prefix++
      erased += prev.letters.length - prefix
      if (prefix) {
        if (!prev.origin || !f.origin) geometry = false
        else if (Math.hypot(f.origin[0] - prev.origin[0], f.origin[1] - prev.origin[1]) >= 1)
          shifts++
      }
    } else pages.push({ peak: 0 })
    const carried = prev?.text === f.text && prev.page.split('/')[0] === f.page.split('/')[0]
    visibleMs += next - f.t
    if (!carried) {
      const retained = same ? retainedLength(prev.letters, letters) : 0
      added += letters.length - retained
      if (same) removed += prev.letters.length - retained
    }
    const finish = bySpeed((v) => {
      const times = carried ? [...prev.finish[v]] : same ? prev.finish[v].slice(0, prefix) : []
      while (times.length < letters.length)
        times.push(Math.max(f.t, times.at(-1) ?? f.t) + 1000 / v)
      return times
    })
    prev = { ...f, letters, next, finish, carried }
    spans.push(prev)
    const page = pages.at(-1)
    page.peak = Math.max(page.peak, letters.length)
    page.length = letters.length
    page.short = bySpeed((v) => finish[v].at(-1) > next + 1e-6)
    page.gapMs = bySpeed((v) => (page.short[v] ? finish[v].at(-1) - next : 0))
  }
  return { spans, pages, erased, added, removed, visibleMs, shifts: geometry ? shifts : null }
}

// Find the end of the shortest prefix that contains all required groups.
// Alternatives are plain text. Avoid e.g. matching "5%" inside "15%".
function contains(s, word) {
  const w = clean(word)
  for (let at = s.indexOf(w); at >= 0; at = s.indexOf(w, at + 1)) {
    if (/^\d/u.test(w) && /[\d.]/u.test(s[at - 1] ?? '')) continue
    if (/\d$/u.test(w) && /[\d.]/u.test(s[at + w.length] ?? '')) continue
    if (
      /[零一二三四五六七八九十百千万亿]$/u.test(w) &&
      /[零一二三四五六七八九十百千万亿]/u.test(s[at + w.length] ?? '')
    )
      continue
    return at + w.length
  }
  return Infinity
}

function lastRequired(letters, groups) {
  const s = clean(letters.join(''))
  const end = Math.max(...groups.map((g) => Math.min(...g.map((w) => contains(s, w)))))
  if (!Number.isFinite(end)) return -1
  let n = 0
  return letters.findIndex((c) => (n += clean(c).length) >= end)
}

export function match(spans, groups, alerts = [], minMs = 100) {
  assert.ok(groups.length && groups.every((g) => g.length && g.every((w) => clean(w))))
  assert.ok(alerts.every((w) => clean(w)))
  let hit = null,
    run,
    alertMs = 0,
    firstAlert = null
  for (const f of spans) {
    const s = clean(f.text)
    const alert = alerts.some((w) => Number.isFinite(contains(s, w)))
    const last = lastRequired(f.letters, groups)
    if (alert) {
      alertMs += f.next - f.t
      firstAlert ??= f.t
    }
    // Removal within the same page withdraws the match. A normal page turn
    // does not undo completed content. Explicit contradictions always reset it.
    if (alert || last < 0) {
      if (alert || (hit === run && run?.page === f.page)) hit = null
      run = undefined
      continue
    }
    if (!run || run.until !== f.t || (hit && run.page !== f.page && !f.carried))
      run = { t: f.t, read: bySpeed(() => null) }
    if (!f.carried || !run.page) run.page = f.page
    run.until = f.next
    for (const v of speeds) {
      // A retained prefix can finish after further appends. A replacement
      // discards any progress from the first changed character onwards.
      const finish = f.finish[v][last]
      if (finish <= f.next + 1e-6) run.read[v] ??= finish
    }
    if (run.until - run.t >= minMs) hit ??= run
  }
  return {
    at: hit?.t ?? null,
    read: hit?.read ?? bySpeed(() => null),
    firstAlert,
    alertMs: +alertMs.toFixed(3)
  }
}

function union(windows) {
  let ms = 0,
    last = -Infinity
  for (const [a, b] of windows.sort((x, y) => x[0] - y[0])) {
    ms += Math.max(0, b - Math.max(last, a))
    last = Math.max(last, b)
  }
  return ms
}

// Rectangles must share one coordinate system, not overlay-local vs video-local.
export function overlap(spans, regions) {
  if (!regions?.length) return null
  const windows = [],
    blocked = []
  const valid = (r) => r?.length === 4 && r.every(Number.isFinite) && r[2] > 0 && r[3] > 0
  for (const { start, end, box } of regions) {
    assert.ok(valid(box) && Number.isFinite(start) && Number.isFinite(end) && start < end)
    windows.push([start, end])
    const [x, y, w, h] = box
    for (const f of spans) {
      const a = Math.max(start, f.t),
        b = Math.min(end, f.next)
      if (b <= a) continue
      if (!valid(f.box)) return null
      const [u, v, r, s] = f.box
      if (u < x + w && x < u + r && v < y + h && y < v + s) blocked.push([a, b])
    }
  }
  return {
    intersectionMs: union(blocked),
    regionMs: union(windows),
    riskPct: percent(union(blocked), union(windows))
  }
}

// Project the measured demo waveform into the same CSS pixels as the overlay DOM.
export function playerOverlap(spans, layout, end, offsetY = 0) {
  if (!layout || !spans.length) return null
  const { overlay, waveform } = layout
  assert.ok(overlay.width === 556 && overlay.height === 122, 'Unexpected benchmark window')
  const [x, y, w, h] = waveform
  return overlap(spans, [
    {
      start: 0,
      end,
      box: [x - overlay.x, y - overlay.y - offsetY, w, h]
    }
  ])
}

export function score(row, ref) {
  const { spans, pages, erased, shifts, added, removed, visibleMs } = timeline(row.trace.frames)
  const seen = ref.anchors?.map((group) => match(spans, [group]).at !== null)
  const flagged = spans.filter((f) =>
    ref.review?.some((w) => Number.isFinite(contains(clean(f.text), w)))
  )
  const result = {
    id: row.id,
    pages: pages.length,
    peaks: pages.map((p) => p.peak),
    finalChars: pages.reduce((n, p) => n + p.length, 0),
    erased,
    shifts,
    added,
    removed,
    visibleMs: +visibleMs.toFixed(3),
    gapMs: bySpeed((v) => pages.map((p) => +p.gapMs[v].toFixed(3))),
    short: bySpeed((v) => pages.filter((p) => p.short[v]).length),
    anchors: seen,
    overlap: overlap(spans, ref.regions),
    review: flagged.map((f) => ({ from: f.t, to: f.next, text: f.text })),
    maxGapMs: row.trace.maxGapMs,
    syncRttMs: row.trace.syncRttMs,
    framesLate: row.framesLate,
    worstFeedMs: +row.worst.toFixed(3)
  }
  if (ref.layout === 'waveform-1440x720') {
    assert.ok(row.layout && row.trace.stopMs >= row.end, 'Missing or truncated demo')
    result.overlap = playerOverlap(spans, row.layout, row.end)
    result.movedUp = playerOverlap(spans, row.layout, row.end, -row.layout.overlay.height)
  }
  if (!ref.base) return result
  assert.ok(Number.isFinite(row.second))
  const rules = {
    base: ref.base,
    detail: [...ref.base, ...ref.detail],
    full: [...ref.base, ...ref.detail, ...ref.qualifiers]
  }
  result.nextMs = row.second
  for (const [name, groups] of Object.entries(rules)) {
    const m = match(spans, groups, ref.alerts)
    const onTime = m.at !== null && m.at < row.second
    result[name] = {
      ...m,
      onTime,
      evidenceMs: ref.evidenceMs?.[name] ?? null,
      lagMs:
        m.at === null || !Number.isFinite(ref.evidenceMs?.[name])
          ? null
          : +(m.at - ref.evidenceMs[name]).toFixed(3),
      marginMs: m.at === null ? null : +(row.second - m.at).toFixed(3),
      readable: bySpeed(
        (v) => onTime && m.read[v] !== null && m.read[v] < row.second && m.firstAlert === null
      )
    }
  }
  return result
}

export function meanLateMs(rows, name = 'detail') {
  const margins = rows.filter((r) => r[name]).map((r) => r[name].marginMs)
  if (!margins.length || !margins.every(Number.isFinite)) return null
  return margins.reduce((n, ms) => n + Math.max(0, -ms), 0) / margins.length
}

export function summarize(rows) {
  assert.ok(rows.length)
  const sum = (fn) => rows.reduce((n, r) => n + fn(r), 0)
  const anchors = rows.flatMap((r) => r.anchors ?? [])
  const pairs = rows.filter((r) => r.detail)
  const peaks = rows.flatMap((r) => r.peaks)
  const visibleMs = sum((r) => r.visibleMs)
  const perSecond = (count) => (visibleMs > 0 ? +((1000 * count) / visibleMs).toFixed(2) : null)
  const group = (name) => {
    const lags = pairs.flatMap((r) => (r[name].lagMs === null ? [] : [Math.max(0, r[name].lagMs)]))
    const timed = pairs.filter((r) => Number.isFinite(r[name].evidenceMs))
    return {
      meanLateMs: meanLateMs(pairs, name),
      stableHits: pairs.filter((r) => r[name].at !== null).length,
      beforeNext: pairs.filter((r) => r[name].onTime).length,
      readableBeforeNext: bySpeed((v) => pairs.filter((r) => r[name].readable[v]).length),
      alertClips: pairs.filter((r) => r[name].firstAlert !== null).length,
      lag: timed.length
        ? {
            labeled: timed.length,
            n: lags.length,
            within500: lags.filter((v) => v <= 500).length,
            p50: q(lags, 0.5),
            p95: q(lags, 0.95)
          }
        : null
    }
  }
  return {
    clips: rows.length,
    emptyClips: rows.filter((r) => !r.pages).length,
    pages: peaks.length,
    peakP95: q(peaks, 0.95),
    finalChars: sum((r) => r.finalChars),
    erased: sum((r) => r.erased),
    erasedPer100: percent(
      sum((r) => r.erased),
      sum((r) => r.finalChars)
    ),
    prefixShifts: rows.some((r) => r.shifts === null) ? null : sum((r) => r.shifts),
    shortPages: bySpeed((v) => sum((r) => r.short[v])),
    visibleMs: +visibleMs.toFixed(3),
    addedPerSecond: perSecond(sum((r) => r.added)),
    removedPerSecond: perSecond(sum((r) => r.removed)),
    readingGapMs: bySpeed((v) => {
      const gaps = rows.flatMap((r) => r.gapMs[v])
      return {
        mean: gaps.length ? +(gaps.reduce((a, b) => a + b, 0) / gaps.length).toFixed(2) : null,
        p95: q(gaps, 0.95)
      }
    }),
    anchors: anchors.length
      ? { hits: anchors.filter(Boolean).length, total: anchors.length }
      : null,
    pairs: pairs.length
      ? { n: pairs.length, base: group('base'), detail: group('detail'), full: group('full') }
      : null,
    framesLate: sum((r) => r.framesLate),
    worstFeedMs: Math.max(...rows.map((r) => r.worstFeedMs)),
    maxFrameGapMs: Math.max(...rows.map((r) => r.maxGapMs)),
    maxSyncRttMs: Math.max(...rows.map((r) => r.syncRttMs))
  }
}
