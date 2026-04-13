import { useState, useEffect, useRef, useCallback } from 'react'
import './overlay.css'

interface Caption {
  original: string
  translated: string
  isFinal: boolean
}

interface CaptionEntry {
  id: number
  original: string
  translated: string
  ts: number
}

interface OverlayAPI {
  onCaptionUpdate: (cb: (data: Caption) => void) => () => void
  setIgnoreMouseEvents: (ignore: boolean, options?: { forward: boolean }) => void
}

declare global {
  interface Window { api: OverlayAPI }
}

const REMOVE_AFTER_MS = 2000
const MAX_ENTRIES = 3

export default function Overlay() {
  const [captions, setCaptions] = useState<CaptionEntry[]>([])
  const [currentOriginal, setCurrentOriginal] = useState('')
  const [currentTranslated, setCurrentTranslated] = useState('')
  const idRef = useRef(0)

  useEffect(() => {
    const cleanup = window.api.onCaptionUpdate((data) => {
      if (data.isFinal) {
        const original = data.original || currentOriginal
        const translated = data.translated || ''
        if (original) {
          const id = ++idRef.current
          setCaptions(prev => {
            const next = [...prev, { id, original, translated, ts: Date.now() }]
            while (next.length > MAX_ENTRIES) next.shift()
            return next
          })
        }
        setCurrentOriginal('')
        setCurrentTranslated('')
      } else {
        // Streaming update: original appears first, translation fills in progressively
        if (data.original) setCurrentOriginal(data.original)
        if (data.translated) setCurrentTranslated(data.translated)
      }
    })
    return cleanup
  }, [])

  // Auto-remove old captions
  useEffect(() => {
    const timer = setInterval(() => {
      const now = Date.now()
      setCaptions(prev => prev.filter(c => now - c.ts < REMOVE_AFTER_MS))
    }, 500)
    return () => clearInterval(timer)
  }, [])

  // Click-through
  useEffect(() => {
    const onLeave = () => window.api.setIgnoreMouseEvents(true, { forward: true })
    document.addEventListener('mouseleave', onLeave)
    return () => document.removeEventListener('mouseleave', onLeave)
  }, [])

  const handleMouseEnter = useCallback(() => {
    window.api.setIgnoreMouseEvents(false)
  }, [])

  const handleMouseLeave = useCallback(() => {
    window.api.setIgnoreMouseEvents(true, { forward: true })
  }, [])

  const hasContent = captions.length > 0 || currentOriginal || currentTranslated
  if (!hasContent) return null

  return (
    <div
      className="overlay-container"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      {captions.map((entry) => (
        <div key={entry.id} className="caption-item caption-history">
          <div className="caption-translated">
            {entry.translated || entry.original}
          </div>
          {entry.translated && entry.original !== entry.translated && (
            <div className="caption-original">{entry.original}</div>
          )}
        </div>
      ))}

      {(currentOriginal || currentTranslated) && (
        <div className="caption-item caption-current">
          {currentTranslated ? (
            <>
              <div className="caption-translated">
                {currentTranslated}
                <span className="typing-indicator" />
              </div>
              {currentOriginal !== currentTranslated && (
                <div className="caption-original">{currentOriginal}</div>
              )}
            </>
          ) : (
            <div className="caption-translated">
              {currentOriginal}
              <span className="typing-indicator" />
            </div>
          )}
        </div>
      )}
    </div>
  )
}
