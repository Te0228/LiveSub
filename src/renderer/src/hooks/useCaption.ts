import { useEffect } from 'react'
import { useCaptionStore } from '../stores/captionStore'

export function useCaption() {
  const store = useCaptionStore()

  useEffect(() => {
    const cleanupCaption = window.api.onCaptionUpdate((data) => {
      store.setCaption(data.original, data.translated)
    })

    const cleanupStatus = window.api.onStatusUpdate((data) => {
      store.setStatus(data.state, data.error)
    })

    const cleanupTranscript = window.api.onTranscriptAppend((entry) => {
      store.addTranscript(entry)
    })

    return () => {
      cleanupCaption()
      cleanupStatus()
      cleanupTranscript()
    }
  }, [])

  return store
}

export function useInitialize() {
  const store = useCaptionStore()

  useEffect(() => {
    async function init() {
      try {
        // Load settings
        const settings = await window.api.getSettings()
        store.setSettings(settings as AppSettings)

        // Load audio devices
        const devices = await window.api.listAudioDevices()
        store.setAudioDevices(devices as AudioDevice[])

        // Load whisper models
        const models = await window.api.listWhisperModels()
        store.setWhisperModels(models as ModelInfo[])

        // Check Ollama status
        const connected = await window.api.checkOllamaStatus()
        store.setOllamaConnected(connected)

        if (connected) {
          const ollamaModels = await window.api.listOllamaModels()
          store.setOllamaModels(ollamaModels)
        }
      } catch (error) {
        console.error('Initialization error:', error)
      }
    }

    init()
  }, [])
}
