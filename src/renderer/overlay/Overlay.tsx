import { useState, useEffect, useRef } from 'react'

interface Caption {
  original: string
  translated: string
  isFinal: boolean
}

interface OverlayAPI {
  onCaptionUpdate: (cb: (data: Caption) => void) => () => void
  setIgnoreMouseEvents: (ignore: boolean, options?: { forward: boolean }) => void
}

declare global {
  interface Window { api: OverlayAPI }
}

export default function Overlay() {
  const [translated, setTranslated] = useState('')
  const [original, setOriginal] = useState('')
  const [visible, setVisible] = useState(false)
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    const cleanup = window.api.onCaptionUpdate((data) => {
      if (data.translated) setTranslated(data.translated)
      if (data.original)   setOriginal(data.original)
      setVisible(true)

      // Auto-hide 8 seconds after the last final caption
      if (data.isFinal) {
        if (hideTimer.current) clearTimeout(hideTimer.current)
        hideTimer.current = setTimeout(() => setVisible(false), 8000)
      }
    })
    return cleanup
  }, [])

  // Click-through on transparent areas
  useEffect(() => {
    const onEnter = () => window.api.setIgnoreMouseEvents(false)
    const onLeave = () => window.api.setIgnoreMouseEvents(true, { forward: true })
    document.addEventListener('mouseenter', onEnter)
    document.addEventListener('mouseleave', onLeave)
    return () => {
      document.removeEventListener('mouseenter', onEnter)
      document.removeEventListener('mouseleave', onLeave)
    }
  }, [])

  if (!visible) return null

  return (
    <div style={{
      position: 'fixed',
      bottom: 32,
      left: '50%',
      transform: 'translateX(-50%)',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      gap: 6,
      pointerEvents: 'none',
      maxWidth: '88vw',
    }}>
      {/* Chinese translation — primary, large */}
      {translated && (
        <div
          onMouseEnter={() => window.api.setIgnoreMouseEvents(false)}
          onMouseLeave={() => window.api.setIgnoreMouseEvents(true, { forward: true })}
          style={{
            pointerEvents: 'auto',
            background: 'rgba(0,0,0,0.82)',
            color: '#fff',
            fontSize: 24,
            fontWeight: 600,
            lineHeight: 1.5,
            padding: '10px 22px',
            borderRadius: 10,
            maxWidth: 780,
            textAlign: 'center',
            userSelect: 'text',
            fontFamily: '-apple-system, "PingFang SC", "Microsoft YaHei", sans-serif',
            textShadow: '0 1px 3px rgba(0,0,0,0.6)',
            letterSpacing: 0.5,
          }}
        >
          {translated}
        </div>
      )}

      {/* Original — smaller, dimmer */}
      {original && (
        <div
          onMouseEnter={() => window.api.setIgnoreMouseEvents(false)}
          onMouseLeave={() => window.api.setIgnoreMouseEvents(true, { forward: true })}
          style={{
            pointerEvents: 'auto',
            background: 'rgba(0,0,0,0.55)',
            color: '#ccc',
            fontSize: 15,
            lineHeight: 1.4,
            padding: '5px 14px',
            borderRadius: 7,
            maxWidth: 780,
            textAlign: 'center',
            userSelect: 'text',
            fontFamily: '-apple-system, sans-serif',
          }}
        >
          {original}
        </div>
      )}
    </div>
  )
}
