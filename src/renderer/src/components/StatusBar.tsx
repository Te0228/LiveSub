import { useCaptionStore } from '../stores/captionStore'

const STATUS_CONFIG: Record<string, { label: string; color: string; pulse: boolean }> = {
  idle: { label: '待机', color: 'bg-gray-500', pulse: false },
  listening: { label: '监听中', color: 'bg-green-500', pulse: true },
  transcribing: { label: '转录中', color: 'bg-blue-500', pulse: true },
  translating: { label: '翻译中', color: 'bg-purple-500', pulse: true },
  error: { label: '错误', color: 'bg-red-500', pulse: false }
}

export function StatusBar() {
  const { status, error, ollamaConnected, currentOriginal, currentTranslated } = useCaptionStore()
  const config = STATUS_CONFIG[status] || STATUS_CONFIG.idle

  return (
    <div className="bg-[var(--bg-card)] rounded-lg p-4">
      {/* Status indicators */}
      <div className="flex items-center gap-4 mb-3">
        <div className="flex items-center gap-2">
          <div className={`w-2.5 h-2.5 rounded-full ${config.color} ${config.pulse ? 'animate-pulse' : ''}`} />
          <span className="text-sm font-medium">{config.label}</span>
        </div>

        <div className="flex items-center gap-2">
          <div className={`w-2 h-2 rounded-full ${ollamaConnected ? 'bg-green-500' : 'bg-red-500'}`} />
          <span className="text-xs text-[var(--text-secondary)]">
            Ollama {ollamaConnected ? '已连接' : '未连接'}
          </span>
        </div>

        {error && (
          <span className="text-xs text-red-400 ml-auto">{error}</span>
        )}
      </div>

      {/* Current caption preview */}
      {(currentOriginal || currentTranslated) && (
        <div className="border-t border-gray-700/50 pt-3 space-y-1">
          {currentOriginal && (
            <p className="text-sm text-[var(--text-secondary)]">{currentOriginal}</p>
          )}
          {currentTranslated && (
            <p className="text-base text-[var(--text-primary)] font-medium">{currentTranslated}</p>
          )}
        </div>
      )}
    </div>
  )
}
