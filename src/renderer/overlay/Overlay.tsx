import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { correctedCaptionPage, displayedCaptionPrefix, joinedEnding, pages } from './pages'
import './overlay.css'

interface Caption {
  segment: number
  original: string
  translated: string
  isFinal: boolean
  reset?: boolean
  sourceLanguage?: 'ja'
}
type Action = 'ready' | 'enter' | 'leave' | 'start' | 'move' | 'end'
interface OverlayAPI {
  onCaptionUpdate: (cb: (data: Caption) => void) => () => void
  onEnglish: (cb: (enabled: boolean) => void) => () => void
  control: (action: Action, x?: number, y?: number) => void
}
const api = (window as unknown as { api: OverlayAPI }).api

export default function Overlay() {
  const [row, setRow] = useState<Caption & {
    text: string; page: number; cut: number; preceding?: string[]
  }>()
  const [english, setEnglish] = useState(false)
  const drag = useRef<number | undefined>(undefined)
  const displayed = useRef<{ segment: number; prefix: string[] } | undefined>(undefined)
  useLayoutEffect(() => {
    if (!row?.preceding) return
    const previous = displayed.current?.segment === row.segment ? displayed.current.prefix : []
    displayed.current = {
      segment: row.segment,
      prefix: displayedCaptionPrefix(previous, row.preceding, row.text)
    }
  }, [row])
  useEffect(() => {
    function move(e: PointerEvent) {
      if (drag.current === e.pointerId)
        api.control(
          'move',
          Math.round(window.screenX + e.clientX),
          Math.round(window.screenY + e.clientY)
        )
    }
    function end(e: PointerEvent) {
      if (drag.current !== e.pointerId) return
      drag.current = undefined
      api.control('end')
      if (document.querySelector('.caption-item:hover')) api.control('enter')
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
    window.addEventListener('lostpointercapture', end)
    const off = api.onEnglish(setEnglish)
    api.control('ready')
    let active: Caption | undefined,
      page = 0,
      cut = 0,
      shownAt = 0,
      lines: string[] = []
    let reading: { segment: number; page: number; letters: string[]; ends: number[] } | undefined
    let timer: number
    const clear = () => {
      window.clearTimeout(timer)
      reading = undefined
      setRow(undefined)
      drag.current = undefined
      api.control('end')
      api.control('leave')
    }
    function show() {
      if (!active) return
      window.clearTimeout(timer)
      const text = lines[page]
      const preceding = active.sourceLanguage === 'ja' && active.translated && !active.isFinal
        ? lines.slice(0, page)
        : undefined
      setRow({ ...active, text, page, cut, preceding })
      const more = page + 1 < lines.length
      const dwell = Math.max(900, Math.min(2000, text.length * 125))
      let untilNextPage = Math.max(0, shownAt + dwell - performance.now())
      // Time added words from when they actually appear. A later sentence
      // always interrupts immediately, even while this page is still visible.
      if (active.sourceLanguage === 'ja') {
        const now = performance.now()
        const letters = Array.from(text).filter((c) => c.trim())
        let keep = 0
        if (reading?.segment === active.segment && reading.page === page)
          while (keep < letters.length && reading.letters[keep] === letters[keep]) keep++
        const ends = reading?.ends.slice(0, keep) ?? []
        while (ends.length < letters.length) ends.push(Math.max(now, ends.at(-1) ?? now) + 1000 / 7)
        reading = { segment: active.segment, page, letters, ends }
        untilNextPage = Math.min(2500, Math.max(shownAt + 900, (ends.at(-1) ?? now) + 40) - now)
      }
      timer = window.setTimeout(
        () => {
          if (more) {
            page++
            shownAt = performance.now()
            show()
          } else clear()
        },
        more ? Math.max(0, untilNextPage) : active.isFinal ? 4000 : 6500
      )
    }
    const unsubscribe = api.onCaptionUpdate((event) => {
      if (event.reset) {
        active = undefined
        displayed.current = undefined
        clear()
        return
      }
      if (!event.original || (!event.translated && !event.isFinal)) return
      const same = event.segment === active?.segment
      if (
        active &&
        (event.segment < active.segment ||
          (same && (active.isFinal || (event.translated === active.translated && !event.isFinal))))
      )
        return
      const prior = lines[page]
      lines = pages(event.translated || event.original)
      if (!lines.length) return
      cut =
        event.sourceLanguage === 'ja' && event.translated && (!same || page === 0)
          ? joinedEnding(event.translated, lines, event.isFinal)
          : 0
      if (cut) lines = [event.translated]
      // A source-only final has different page boundaries from a Chinese draft.
      if (!same || (event.sourceLanguage === 'ja' && !event.translated)) {
        page = 0
        shownAt = performance.now()
      }
      if (same && event.sourceLanguage === 'ja' && event.isFinal && event.translated) {
        const previous = displayed.current?.segment === event.segment ? displayed.current.prefix : []
        const corrected = correctedCaptionPage(page, lines, previous)
        if (corrected < page) {
          page = corrected
          shownAt = performance.now()
        }
      }
      // A correction can move a clause boundary. Give newly revealed words time
      // to be read without restarting the clock on every appended syllable.
      if (
        same &&
        prior &&
        lines[page] &&
        lines[page + 1] &&
        !prior.startsWith(lines[page].replace(/[，。！？,!.?]$/, ''))
      ) {
        shownAt = Math.max(shownAt, performance.now() - Math.max(0, lines[page].length * 125 - 600))
      }
      page = Math.min(page, lines.length - 1)
      active = event
      show()
    })
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      window.removeEventListener('lostpointercapture', end)
      unsubscribe()
      off()
      clear()
    }
  }, [])
  if (!row) return null
  return (
    <div className="overlay-container">
      <div
        className="caption-item caption-current"
        data-language={row.sourceLanguage}
        data-segment={row.segment}
        data-page={row.page}
        data-final={row.isFinal}
        onMouseEnter={() => api.control('enter')}
        onMouseLeave={() => api.control('leave')}
        onPointerDown={(e) => {
          if (e.button !== 0 || drag.current !== undefined) return
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = e.pointerId
          api.control(
            'start',
            Math.round(window.screenX + e.clientX),
            Math.round(window.screenY + e.clientY)
          )
        }}
      >
        <div className="caption-translated">
          {row.cut ? (
            <>
              <span>{row.text.slice(0, row.cut)}</span>
              <span>{row.text.slice(row.cut)}</span>
            </>
          ) : row.text}
        </div>
        {english && row.translated && row.original !== row.translated && (
          <div className="caption-original">{row.original}</div>
        )}
      </div>
    </div>
  )
}
