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
  onEnglish: (callback: (english: boolean) => void) => {
    const handler = (_event: unknown, enabled: boolean) => callback(enabled)
    ipcRenderer.on('overlay:english', handler)
    return () => ipcRenderer.removeListener('overlay:english', handler)
  },
  control: (action: 'ready' | 'enter' | 'leave' | 'start' | 'move' | 'end', x?: number, y?: number) =>
    ipcRenderer.send('overlay:control', action, { x, y })
}

if (process.contextIsolated) contextBridge.exposeInMainWorld('api', overlayAPI)
