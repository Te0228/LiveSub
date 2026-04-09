import { useCaption, useInitialize } from './hooks/useCaption'
import { StatusBar } from './components/StatusBar'
import { AudioDeviceSelector } from './components/AudioDeviceSelector'
import { ModelSelector } from './components/ModelSelector'
import { TranscriptView } from './components/TranscriptView'
import { TitleBar } from './components/TitleBar'

export default function App() {
  useInitialize()
  const { isRunning, status } = useCaption()

  const handleStart = async () => {
    try {
      await window.api.startPipeline()
      useCaptionStore().setIsRunning(true)
    } catch (error) {
      console.error('Failed to start pipeline:', error)
    }
  }

  const handleStop = async () => {
    try {
      await window.api.stopPipeline()
      useCaptionStore().setIsRunning(false)
    } catch (error) {
      console.error('Failed to stop pipeline:', error)
    }
  }

  return (
    <div className="flex flex-col h-screen bg-[var(--bg-primary)]">
      <TitleBar />

      <div className="flex-1 flex flex-col p-4 gap-4 overflow-hidden">
        {/* Status Bar */}
        <StatusBar />

        {/* Controls Row */}
        <div className="flex gap-4">
          <div className="flex-1">
            <AudioDeviceSelector />
          </div>
          <div className="flex-1">
            <ModelSelector />
          </div>
        </div>

        {/* Start/Stop Button */}
        <div className="flex justify-center">
          <button
            onClick={isRunning ? handleStop : handleStart}
            className={`px-8 py-3 rounded-lg text-white font-medium text-lg transition-all ${
              isRunning
                ? 'bg-red-600 hover:bg-red-700'
                : 'bg-[var(--accent)] hover:bg-[var(--accent-hover)]'
            } ${status === 'error' ? 'opacity-50' : ''}`}
          >
            {isRunning ? '停止采集' : '开始采集'}
          </button>
        </div>

        {/* Transcript Area */}
        <div className="flex-1 min-h-0">
          <TranscriptView />
        </div>
      </div>
    </div>
  )
}

// Need to import the store for direct access
import { useCaptionStore } from './stores/captionStore'
