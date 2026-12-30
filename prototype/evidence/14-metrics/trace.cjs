// Injected only into the benchmark window. Never record a user's live session.
const { performance } = require('node:perf_hooks')

function install() {
  const frames = []
  let active = true,
    last,
    previous = 0,
    maxGapMs = 0
  function sample() {
    if (!active) return
    const t = performance.now()
    if (previous) maxGapMs = Math.max(maxGapMs, t - previous)
    previous = t
    const el = document.querySelector('.caption-item')
    const text = el?.querySelector('.caption-translated')
    const page = el ? el.dataset.segment + '/' + el.dataset.page : null
    const state = { page, text: text?.textContent || '' }
    if (text) {
      const b = el.getBoundingClientRect()
      state.box = [b.x, b.y, b.width, b.height]
      const range = document.createRange()
      range.selectNodeContents(text)
      const r = range.getClientRects()[0]
      if (r) state.origin = [r.x, r.y]
    }
    const key = JSON.stringify(state)
    if (key !== last) frames.push({ t, ...state })
    last = key
    requestAnimationFrame(sample)
  }
  sample()
  window.finishTrace = () =>
    new Promise((resolve) => {
      const begin = performance.now()
      function check() {
        if (
          performance.now() - begin < 12000 &&
          (performance.now() - begin < 100 || frames.at(-1)?.page != null)
        ) {
          requestAnimationFrame(check)
          return
        }
        active = false
        resolve({ frames, maxGapMs, stopMs: performance.now() })
      }
      check()
    })
}

exports.prepare = async function (wc) {
  // Map renderer performance.now() to the PCM clock using the lowest-RTT midpoint.
  let best = Infinity,
    offset
  for (let i = 0; i < 7; i++) {
    const a = performance.now()
    const remote = await wc.executeJavaScript('performance.now()')
    const b = performance.now()
    if (b - a < best) {
      best = b - a
      offset = (a + b) / 2 - remote
    }
  }
  await wc.executeJavaScript('(' + install.toString() + ')()')
  return async (start) => {
    const trace = await wc.executeJavaScript('window.finishTrace()')
    const ms = (t) => +(t + offset - start).toFixed(3)
    const frames = trace.frames.map((f) => ({ ...f, t: ms(f.t) }))
    if (
      frames[0]?.page !== null ||
      frames.at(-1)?.page !== null ||
      frames.some((f) => f.page?.endsWith('/undefined'))
    ) {
      throw new Error('Trace missing a page ID or initial/final clear. Rebuild overlay and retry.')
    }
    return {
      frames,
      stopMs: ms(trace.stopMs),
      maxGapMs: +trace.maxGapMs.toFixed(3),
      syncRttMs: +best.toFixed(3)
    }
  }
}
