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
  whisperModel: 'medium',
  sourceLanguage: 'auto',
  targetLanguage: 'zh',
  vadThreshold: 0.5,
  vadSilenceDurationMs: 500,
  overlayFontSize: 22,
  overlayOpacity: 0.8,
  showOriginalText: true
}
