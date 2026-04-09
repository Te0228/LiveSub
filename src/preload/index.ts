import { contextBridge, ipcRenderer } from 'electron'

const api = {
  // Audio
  listAudioDevices: (): Promise<unknown[]> => ipcRenderer.invoke('audio:list-devices'),
  startCapture: (deviceId: number): Promise<void> => ipcRenderer.invoke('audio:start-capture', deviceId),
  stopCapture: (): Promise<void> => ipcRenderer.invoke('audio:stop-capture'),

  // Whisper
  listWhisperModels: (): Promise<unknown[]> => ipcRenderer.invoke('whisper:list-models'),
  loadWhisperModel: (modelPath: string): Promise<void> =>
    ipcRenderer.invoke('whisper:load-model', modelPath),

  // Ollama
  listOllamaModels: (): Promise<string[]> => ipcRenderer.invoke('ollama:list-models'),
  checkOllamaStatus: (): Promise<boolean> => ipcRenderer.invoke('ollama:check-status'),

  // Pipeline
  startPipeline: (): Promise<void> => ipcRenderer.invoke('pipeline:start'),
  stopPipeline: (): Promise<void> => ipcRenderer.invoke('pipeline:stop'),
  getPipelineStatus: (): Promise<string> => ipcRenderer.invoke('pipeline:get-status'),

  // Settings
  getSettings: (): Promise<unknown> => ipcRenderer.invoke('settings:get'),
  setSettings: (settings: Record<string, unknown>): Promise<void> =>
    ipcRenderer.invoke('settings:set', settings),

  // Events from main
  onCaptionUpdate: (callback: (data: { original: string; translated: string; isFinal: boolean }) => void) => {
    const handler = (_event: unknown, data: { original: string; translated: string; isFinal: boolean }) => callback(data)
    ipcRenderer.on('caption:update', handler)
    return () => ipcRenderer.removeListener('caption:update', handler)
  },
  onStatusUpdate: (callback: (data: { state: string; error?: string }) => void) => {
    const handler = (_event: unknown, data: { state: string; error?: string }) => callback(data)
    ipcRenderer.on('status:update', handler)
    return () => ipcRenderer.removeListener('status:update', handler)
  },
  onTranscriptAppend: (callback: (entry: { timestamp: number; original: string; translated: string }) => void) => {
    const handler = (_event: unknown, entry: { timestamp: number; original: string; translated: string }) => callback(entry)
    ipcRenderer.on('transcript:append', handler)
    return () => ipcRenderer.removeListener('transcript:append', handler)
  },

  // Window controls
  minimizeWindow: () => ipcRenderer.send('window:minimize'),
  maximizeWindow: () => ipcRenderer.send('window:maximize'),
  closeWindow: () => ipcRenderer.send('window:close')
}

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-expect-error fallback
  window.api = api
}
