import { useEffect, useRef } from 'react'
import { useCaptionStore } from '../stores/captionStore'

export function TranscriptView() {
  const { transcripts } = useCaptionStore()
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }, [transcripts])

  const formatTime = (timestamp: number) => {
    const date = new Date(timestamp)
    return date.toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    })
  }

  return (
    <div className="bg-[var(--bg-card)] rounded-lg h-full flex flex-col">
      <div className="flex items-center justify-between px-4 py-2 border-b border-gray-700/50">
        <span className="text-sm font-medium text-[var(--text-secondary)]">
          转录历史 ({transcripts.length})
        </span>
        {transcripts.length > 0 && (
          <button
            onClick={() => useCaptionStore.getState().clearTranscripts()}
            className="text-xs text-[var(--text-secondary)] hover:text-red-400 transition-colors"
          >
            清空
          </button>
        )}
      </div>

      <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-3">
        {transcripts.length === 0 ? (
          <div className="flex items-center justify-center h-full text-[var(--text-secondary)] text-sm">
            开始采集后，转录结果将在此处显示
          </div>
        ) : (
          transcripts.map((entry, index) => (
            <div
              key={index}
              className="border-l-2 border-[var(--accent)] pl-3 py-1"
            >
              <div className="text-xs text-[var(--text-secondary)] mb-1">
                {formatTime(entry.timestamp)}
              </div>
              <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
                {entry.original}
              </p>
              <p className="text-sm text-[var(--text-primary)] font-medium leading-relaxed mt-0.5">
                {entry.translated}
              </p>
            </div>
          ))
        )}
      </div>
    </div>
  )
}
