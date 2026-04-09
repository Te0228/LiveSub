import { IpcMain, BrowserWindow } from 'electron'
import { CaptionPipeline } from '../pipeline/CaptionPipeline'
import { SettingsStore } from '../settings/SettingsStore'
import { AppSettings } from '../types'

let store: SettingsStore | null = null

function getStore(): SettingsStore {
  if (!store) store = new SettingsStore()
  return store
}

export function registerIpcHandlers(
  ipcMain: IpcMain,
  pipeline: CaptionPipeline,
  _mainWindow: BrowserWindow,
  _overlayWindow: BrowserWindow
): void {
  // Audio device handlers
  ipcMain.handle('audio:list-devices', async () => {
    return pipeline.getAudioCapture().listDevices()
  })

  ipcMain.handle('audio:start-capture', async (_event, deviceId: number) => {
    await pipeline.getAudioCapture().startCapture(deviceId)
  })

  ipcMain.handle('audio:stop-capture', async () => {
    await pipeline.getAudioCapture().stopCapture()
  })

  // Whisper handlers
  ipcMain.handle('whisper:list-models', () => {
    return pipeline.getWhisper().listModels()
  })

  ipcMain.handle('whisper:load-model', async (_event, modelPath: string) => {
    await pipeline.getWhisper().loadModel(modelPath)
  })

  // Ollama handlers
  ipcMain.handle('ollama:list-models', async () => {
    return pipeline.getTranslator().listModels()
  })

  ipcMain.handle('ollama:check-status', async () => {
    return pipeline.getTranslator().checkStatus()
  })

  // Pipeline handlers
  ipcMain.handle('pipeline:start', async () => {
    const settings = getStore().store
    pipeline.updateSettings(settings)
    await pipeline.start()
  })

  ipcMain.handle('pipeline:stop', async () => {
    await pipeline.stop()
  })

  ipcMain.handle('pipeline:get-status', () => {
    return pipeline.getStatus()
  })

  // Settings handlers
  ipcMain.handle('settings:get', () => {
    return getStore().store
  })

  ipcMain.handle('settings:set', (_event, settings: Partial<AppSettings>) => {
    getStore().setAll(settings)
    pipeline.updateSettings(settings)
  })
}
