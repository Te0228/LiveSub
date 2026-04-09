import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('api', {
  sendAudioChunk: (chunk: Float32Array) => ipcRenderer.send('capture:audio-chunk', chunk),
  onStartCapture: (cb: () => void) => {
    ipcRenderer.on('capture:start', (_event) => cb())
  },
  onStopCapture: (cb: () => void) => {
    ipcRenderer.on('capture:stop', (_event) => cb())
  }
})
