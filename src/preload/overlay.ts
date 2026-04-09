import { contextBridge, ipcRenderer } from 'electron'

const overlayAPI = {
  onCaptionUpdate: (callback: (data: { original: string; translated: string; isFinal: boolean }) => void) => {
    const handler = (_event: unknown, data: { original: string; translated: string; isFinal: boolean }) => callback(data)
    ipcRenderer.on('caption:update', handler)
    return () => ipcRenderer.removeListener('caption:update', handler)
  },
  setIgnoreMouseEvents: (ignore: boolean, options?: { forward: boolean }) => {
    ipcRenderer.send('set-ignore-mouse-events', ignore, options)
  }
}

if (process.contextIsolated) {
  contextBridge.exposeInMainWorld('api', overlayAPI)
}
