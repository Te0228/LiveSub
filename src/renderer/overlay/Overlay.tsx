import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import './overlay.css'

interface Caption {
  segment: number
  original: string
  translated: string
  isFinal: boolean
  reset?: boolean
}

interface Entry extends Caption {
  updated: number
}

interface OverlayAPI {
  onCaptionUpdate: (cb: (data: Caption) => void) => () => void
  setIgnoreMouseEvents: (ignore: boolean, options?: { forward: boolean }) => void
}

// The overlay uses a dedicated preload, separate from the settings window.
const api = (window as unknown as { api: OverlayAPI }).api

// Keep the most recent words when the text outgrows the transparent window.
// Measure actual wrapped lines, including the space taken by the typing dot.
function CaptionText({
  text,
  secondary = false,
  typing = false,
  lines = 1
}: {
  text: string
  secondary?: boolean
  typing?: boolean
  lines?: number
}) {
  const content = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const node = content.current!
    const box = node.parentElement!
    const limit = Math.ceil(parseFloat(getComputedStyle(box).lineHeight) * lines)
    node.textContent = text
    if (box.scrollHeight <= limit) return
    const chars = Array.from(text)
    let lo = 0
    let hi = chars.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      node.textContent = '…' + chars.slice(mid).join('')
      if (box.scrollHeight > limit) lo = mid + 1
      else hi = mid
    }
    node.textContent = '…' + chars.slice(lo).join('')
  }, [text, lines, typing])
  return (
    <div className={secondary ? 'caption-original' : 'caption-translated'} title={text}>
      <span ref={content} />
      {typing && <span className="typing-indicator" />}
    </div>
  )
}

export default function Overlay() {
  const [rows, setRows] = useState<Entry[]>([])

  useEffect(() => {
    const unsubscribe = api.onCaptionUpdate((event) => {
      const updated = performance.now()
      setRows((previous) => {
        if (event.reset) return []
        if (!event.original || (previous.length === 2 && event.segment < previous[0].segment)) return previous
        if (previous.some((row) => row.segment === event.segment && row.isFinal)) return previous
        const rest = previous.filter((row) => row.segment !== event.segment)
        return [...rest, { ...event, updated }].sort((a, b) => a.segment - b.segment).slice(-2)
      })
    })
    const timer = setInterval(() => {
      const now = performance.now()
      setRows((previous) => {
        const retained = previous.filter((row) => now - row.updated < (row.isFinal ? 4000 : 12000))
        return retained.length === previous.length ? previous : retained
      })
    }, 250)
    return () => {
      clearInterval(timer)
      unsubscribe()
    }
  }, [])

  if (!rows.length) return null
  return (
    <div
      className="overlay-container"
      onMouseEnter={() => api.setIgnoreMouseEvents(false)}
      onMouseLeave={() => api.setIgnoreMouseEvents(true, { forward: true })}
    >
      {rows.map((row, i) => (
        <div
          key={row.segment}
          data-segment={row.segment}
          data-final={row.isFinal}
          className={'caption-item ' + (i === rows.length - 1 ? 'caption-current' : 'caption-history')}
        >
          <CaptionText
            text={row.translated || row.original}
            typing={!row.isFinal}
            lines={i === rows.length - 1 ? 2 : 1}
          />
          {row.translated && row.translated !== row.original && i === rows.length - 1 && (
            <CaptionText text={row.original} secondary />
          )}
        </div>
      ))}
    </div>
  )
}
