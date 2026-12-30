import { contextBridge, ipcRenderer } from 'electron'

interface OverlayEvent {
  segment: number
  original: string
  translated: string
  isFinal: boolean
  reset?: boolean
}

const overlayAPI = {
  onCaptionUpdate: (callback: (data: OverlayEvent) => void) => {
    const handler = (_event: unknown, data: OverlayEvent) => callback(data)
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
