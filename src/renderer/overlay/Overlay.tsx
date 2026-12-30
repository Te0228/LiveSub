import { useEffect, useRef, useState } from 'react'
import { pages } from './pages'
import './overlay.css'

interface Caption {
  segment: number
  original: string
  translated: string
  isFinal: boolean
  reset?: boolean
}
type Action = 'ready' | 'enter' | 'leave' | 'start' | 'move' | 'end'
interface OverlayAPI {
  onCaptionUpdate: (cb: (data: Caption) => void) => () => void
  onEnglish: (cb: (enabled: boolean) => void) => () => void
  control: (action: Action, x?: number, y?: number) => void
}
const api = (window as unknown as { api: OverlayAPI }).api

export default function Overlay() {
  const [row, setRow] = useState<Caption & { text: string; page: number }>()
  const [english, setEnglish] = useState(false)
  const drag = useRef<number | undefined>(undefined)
  useEffect(() => {
    function move(e: PointerEvent) {
      if (drag.current === e.pointerId)
        api.control('move', Math.round(window.screenX + e.clientX), Math.round(window.screenY + e.clientY))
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
      shownAt = 0,
      lines: string[] = []
    let timer: number
    const clear = () => {
      window.clearTimeout(timer)
      setRow(undefined)
      drag.current = undefined
      api.control('end')
      api.control('leave')
    }
    function show() {
      if (!active) return
      window.clearTimeout(timer)
      const text = lines[page]
      setRow({ ...active, text, page })
      const more = page + 1 < lines.length
      const dwell = Math.max(900, Math.min(2000, text.length * 125))
      timer = window.setTimeout(
        () => {
          if (more) {
            page++
            shownAt = performance.now()
            show()
          } else clear()
        },
        more ? Math.max(0, shownAt + dwell - performance.now()) : active.isFinal ? 4000 : 6500
      )
    }
    const unsubscribe = api.onCaptionUpdate((event) => {
      if (event.reset) {
        active = undefined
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
      if (!same) {
        page = 0
        shownAt = performance.now()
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
        data-segment={row.segment}
        data-page={row.page}
        data-final={row.isFinal}
        onMouseEnter={() => api.control('enter')}
        onMouseLeave={() => api.control('leave')}
        onPointerDown={(e) => {
          if (e.button !== 0 || drag.current !== undefined) return
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = e.pointerId
          api.control('start', Math.round(window.screenX + e.clientX), Math.round(window.screenY + e.clientY))
        }}
      >
        <div className="caption-translated">{row.text}</div>
        {english && row.translated && row.original !== row.translated && (
          <div className="caption-original">{row.original}</div>
        )}
      </div>
    </div>
  )
}
