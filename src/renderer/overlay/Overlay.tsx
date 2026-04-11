import { useState, useEffect, useRef, useCallback } from 'react'
import './overlay.css'

interface Caption {
  original: string
  translated: string
  isFinal: boolean
}

interface CaptionEntry {
  id: number
  text: string
  ts: number
}

interface OverlayAPI {
  onCaptionUpdate: (cb: (data: Caption) => void) => () => void
  setIgnoreMouseEvents: (ignore: boolean, options?: { forward: boolean }) => void
}

declare global {
  interface Window { api: OverlayAPI }
}

const REMOVE_AFTER_MS = 8000
const MAX_TOTAL_CHARS = 60 // keep history within this char budget

export default function Overlay() {
  const [captions, setCaptions] = useState<CaptionEntry[]>([])
  const [currentText, setCurrentText] = useState('')
  const idRef = useRef(0)
  const currentTextRef = useRef('')

  currentTextRef.current = currentText

  useEffect(() => {
    const cleanup = window.api.onCaptionUpdate((data) => {
      if (data.isFinal) {
        const text = data.translated || currentTextRef.current
        if (text) {
          const id = ++idRef.current
          setCaptions(prev => {
            const next = [...prev, { id, text, ts: Date.now() }]
            // Trim from oldest until total chars fit budget
            let total = next.reduce((sum, c) => sum + c.text.length, 0)
            while (next.length > 1 && total > MAX_TOTAL_CHARS) {
              total -= next[0].text.length
              next.shift()
            }
            return next
          })
        }
        setCurrentText('')
        currentTextRef.current = ''
      } else if (data.translated) {
        setCurrentText(data.translated)
        currentTextRef.current = data.translated
      }
    })
    return cleanup
  }, [])

  // Auto-remove old captions
  useEffect(() => {
    const timer = setInterval(() => {
      const now = Date.now()
      setCaptions(prev => prev.filter(c => now - c.ts < REMOVE_AFTER_MS))
    }, 2000)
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

  const hasContent = captions.length > 0 || currentText
  if (!hasContent) return null

  return (
    <div
      className="overlay-container"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      {captions.map((entry) => (
        <div key={entry.id} className="caption-item caption-history">
          {entry.text}
        </div>
      ))}

      {currentText && (
        <div className="caption-item caption-current">
          {currentText}
          <span className="typing-indicator" />
        </div>
      )}
    </div>
  )
}
