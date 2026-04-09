/// <reference types="vite/client" />

interface CaptionData {
  original: string
  translated: string
  isFinal: boolean
}

interface StatusData {
  state: 'idle' | 'listening' | 'transcribing' | 'translating' | 'error'
  error?: string
}

interface TranscriptEntry {
  timestamp: number
  original: string
  translated: string
}

interface AudioDevice {
  id: number
  name: string
  isDefault: boolean
  isLoopback: boolean
  maxInputChannels: number
  maxOutputChannels: number
}

interface ModelInfo {
  name: string
  path: string
  size: number
}

interface AppSettings {
  audioDeviceId: number
  whisperModel: string
  ollamaModel: string
  ollamaHost: string
  sourceLanguage: string
  targetLanguage: string
  vadThreshold: number
  vadSilenceDurationMs: number
  overlayFontSize: number
  overlayOpacity: number
  showOriginalText: boolean
}

interface Window {
  api: {
    listAudioDevices: () => Promise<AudioDevice[]>
    startCapture: (deviceId: number) => Promise<void>
    stopCapture: () => Promise<void>
    listWhisperModels: () => Promise<ModelInfo[]>
    loadWhisperModel: (modelPath: string) => Promise<void>
    listOllamaModels: () => Promise<string[]>
    checkOllamaStatus: () => Promise<boolean>
    startPipeline: () => Promise<void>
    stopPipeline: () => Promise<void>
    getPipelineStatus: () => Promise<string>
    getSettings: () => Promise<AppSettings>
    setSettings: (settings: Partial<AppSettings>) => Promise<void>
    onCaptionUpdate: (callback: (data: CaptionData) => void) => () => void
    onStatusUpdate: (callback: (data: StatusData) => void) => () => void
    onTranscriptAppend: (callback: (entry: TranscriptEntry) => void) => () => void
    minimizeWindow: () => void
    maximizeWindow: () => void
    closeWindow: () => void
  }
}
