import { create } from 'zustand'

export interface CaptionState {
  // Status
  status: 'idle' | 'listening' | 'transcribing' | 'translating' | 'error'
  error: string | null
  isRunning: boolean

  // Current caption
  currentOriginal: string
  currentTranslated: string

  // Transcript history
  transcripts: TranscriptEntry[]

  // Settings
  settings: AppSettings | null
  audioDevices: AudioDevice[]
  whisperModels: ModelInfo[]
  ollamaModels: string[]
  ollamaConnected: boolean

  // Actions
  setStatus: (status: CaptionState['status'], error?: string) => void
  setCaption: (original: string, translated: string) => void
  addTranscript: (entry: TranscriptEntry) => void
  clearTranscripts: () => void
  setSettings: (settings: AppSettings) => void
  setAudioDevices: (devices: AudioDevice[]) => void
  setWhisperModels: (models: ModelInfo[]) => void
  setOllamaModels: (models: string[]) => void
  setOllamaConnected: (connected: boolean) => void
  setIsRunning: (running: boolean) => void
}

export const useCaptionStore = create<CaptionState>((set) => ({
  status: 'idle',
  error: null,
  isRunning: false,
  currentOriginal: '',
  currentTranslated: '',
  transcripts: [],
  settings: null,
  audioDevices: [],
  whisperModels: [],
  ollamaModels: [],
  ollamaConnected: false,

  setStatus: (status, error) => set({ status, error: error || null }),
  setCaption: (original, translated) =>
    set({ currentOriginal: original, currentTranslated: translated }),
  addTranscript: (entry) =>
    set((state) => ({ transcripts: [...state.transcripts, entry] })),
  clearTranscripts: () => set({ transcripts: [] }),
  setSettings: (settings) => set({ settings }),
  setAudioDevices: (audioDevices) => set({ audioDevices }),
  setWhisperModels: (whisperModels) => set({ whisperModels }),
  setOllamaModels: (ollamaModels) => set({ ollamaModels }),
  setOllamaConnected: (ollamaConnected) => set({ ollamaConnected }),
  setIsRunning: (isRunning) => set({ isRunning })
}))
