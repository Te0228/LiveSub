export interface AudioDevice {
  id: number
  name: string
  isDefault: boolean
  isLoopback: boolean
  maxInputChannels: number
  maxOutputChannels: number
}

export interface CaptureConfig {
  sampleRate: number
  channels: number
  framesPerBuffer: number
}

export interface TranscriptionResult {
  text: string
  segments: Array<{
    start: number
    end: number
    text: string
  }>
  language?: string
}

export interface CaptionData {
  original: string
  translated: string
  isFinal: boolean
}

export interface PipelineStatus {
  state: 'idle' | 'listening' | 'transcribing' | 'translating' | 'error'
  error?: string
}

export interface TranscriptEntry {
  timestamp: number
  original: string
  translated: string
}

export interface AppSettings {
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

export const DEFAULT_SETTINGS: AppSettings = {
  audioDeviceId: -1,
  whisperModel: 'base',
  ollamaModel: 'qwen2.5:7b',
  ollamaHost: 'http://127.0.0.1:11434',
  sourceLanguage: 'en',
  targetLanguage: 'zh',
  vadThreshold: 0.01,
  vadSilenceDurationMs: 800,
  overlayFontSize: 22,
  overlayOpacity: 0.8,
  showOriginalText: true
}
