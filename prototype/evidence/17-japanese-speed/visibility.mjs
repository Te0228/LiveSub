// Count exact final pages that viewers actually had a chance to finish.
// A sentence can be completely translated but preempted before page two.
import { readFileSync } from 'node:fs'
import { timeline } from '../14-metrics/metrics.mjs'
import { pages } from '../../../src/renderer/overlay/pages.ts'

const reports = process.argv.slice(2).map((file) => {
  const rows = readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse)
  let total = 0,
    visible = 0,
    readable = 0
  for (const row of rows) {
    const { spans } = timeline(row.trace.frames)
    for (const event of row.events) {
      if (!event.isFinal || !event.translated) continue
      for (const [i, text] of pages(event.translated).entries()) {
        total++
        const matches = spans.filter(
          (s) => s.page === event.segment + '/' + i && s.text === text && s.next > event.ms
        )
        if (matches.length) visible++
        if (matches.some((s) => s.finish[7].at(-1) <= s.next)) readable++
      }
    }
  }
  return { total, visible, readable }
})
console.log(JSON.stringify(reports))
