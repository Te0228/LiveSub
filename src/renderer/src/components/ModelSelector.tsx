import { useCaptionStore } from '../stores/captionStore'

export function ModelSelector() {
  const { whisperModels, ollamaModels, ollamaConnected, settings } = useCaptionStore()

  const handleWhisperChange = async (e: React.ChangeEvent<HTMLSelectElement>) => {
    const model = e.target.value
    await window.api.setSettings({ whisperModel: model })
    useCaptionStore.getState().setSettings({ ...settings!, whisperModel: model })
  }

  const handleOllamaChange = async (e: React.ChangeEvent<HTMLSelectElement>) => {
    const model = e.target.value
    await window.api.setSettings({ ollamaModel: model })
    useCaptionStore.getState().setSettings({ ...settings!, ollamaModel: model })
  }

  const refreshOllama = async () => {
    const connected = await window.api.checkOllamaStatus()
    useCaptionStore.getState().setOllamaConnected(connected)
    if (connected) {
      const models = await window.api.listOllamaModels()
      useCaptionStore.getState().setOllamaModels(models)
    }
  }

  return (
    <div className="bg-[var(--bg-card)] rounded-lg p-4 space-y-3">
      {/* Whisper Model */}
      <div>
        <label className="text-sm font-medium text-[var(--text-secondary)] block mb-1">
          Whisper 模型
        </label>
        <select
          value={settings?.whisperModel ?? 'base'}
          onChange={handleWhisperChange}
          className="w-full bg-[var(--bg-secondary)] text-[var(--text-primary)] rounded-md px-3 py-2 text-sm border border-gray-700/50 focus:outline-none focus:border-[var(--accent)]"
        >
          {whisperModels.length > 0 ? (
            whisperModels.map((model) => (
              <option key={model.name} value={model.name}>
                {model.name} ({(model.size / 1024 / 1024).toFixed(0)}MB)
              </option>
            ))
          ) : (
            <option value="base">base (需要下载模型)</option>
          )}
        </select>
      </div>

      {/* Ollama Model */}
      <div>
        <div className="flex items-center justify-between mb-1">
          <label className="text-sm font-medium text-[var(--text-secondary)]">
            翻译模型 (Ollama)
          </label>
          <button
            onClick={refreshOllama}
            className="text-xs text-[var(--accent)] hover:text-[var(--accent-hover)] transition-colors"
          >
            刷新
          </button>
        </div>
        <select
          value={settings?.ollamaModel ?? 'qwen2.5:7b'}
          onChange={handleOllamaChange}
          disabled={!ollamaConnected}
          className="w-full bg-[var(--bg-secondary)] text-[var(--text-primary)] rounded-md px-3 py-2 text-sm border border-gray-700/50 focus:outline-none focus:border-[var(--accent)] disabled:opacity-50"
        >
          {ollamaModels.length > 0 ? (
            ollamaModels.map((model) => (
              <option key={model} value={model}>
                {model}
              </option>
            ))
          ) : (
            <option value="qwen2.5:7b">
              {ollamaConnected ? '无可用模型' : 'Ollama 未连接'}
            </option>
          )}
        </select>
        {!ollamaConnected && (
          <p className="text-xs text-[var(--warning)] mt-1">
            请确保 Ollama 正在运行 (ollama serve)
          </p>
        )}
      </div>
    </div>
  )
}
