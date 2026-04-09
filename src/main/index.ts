import {
  app, BrowserWindow, ipcMain, screen,
  Tray, Menu, nativeImage, dialog, desktopCapturer
} from 'electron'
import { join } from 'path'
import { VoiceActivityDetector } from './whisper/VoiceActivityDetector'
import { WhisperManager } from './whisper/WhisperManager'
import { OllamaTranslator } from './translation/OllamaTranslator'
import { SettingsStore } from './settings/SettingsStore'

const isDev = !app?.isPackaged

let overlayWindow: BrowserWindow | null = null
let captureWindow: BrowserWindow | null = null
let tray: Tray | null = null
let isRunning = false

// Core components (initialized after app ready)
let whisper: WhisperManager
let translator: OllamaTranslator
let vad: VoiceActivityDetector
let settings: SettingsStore

// ── Overlay window (transparent, always-on-top subtitle display) ──────────
function createOverlayWindow(): BrowserWindow {
  const { width: sw, height: sh } = screen.getPrimaryDisplay().size

  const win = new BrowserWindow({
    width: Math.min(sw - 40, 860),
    height: 160,
    x: Math.round((sw - Math.min(sw - 40, 860)) / 2),
    y: sh - 180,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: true,
    hasShadow: false,
    focusable: false,
    webPreferences: {
      preload: join(__dirname, '../preload/overlay.js'),
      contextIsolation: true,
      sandbox: false
    }
  })

  win.setIgnoreMouseEvents(true, { forward: true })

  if (process.platform === 'darwin') {
    win.setAlwaysOnTop(true, 'floating')
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  }

  if (isDev && process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(`${process.env['ELECTRON_RENDERER_URL']}/overlay/`)
  } else {
    win.loadFile(join(__dirname, '../renderer/overlay/index.html'))
  }

  return win
}

// ── Hidden capture window (runs Web Audio API via getDisplayMedia) ──────────
function createCaptureWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 640, height: 480,
    show: false,
    skipTaskbar: true,
    title: 'LiveSub — 选择音频来源',
    webPreferences: {
      preload: join(__dirname, '../preload/capture.js'),
      contextIsolation: true,
      sandbox: false
    }
  })

  // Handle getDisplayMedia() calls from the renderer.
  // With useSystemPicker:false (default), this handler is ALWAYS called.
  // Strategy:
  //   1. Try desktopCapturer.getSources() — succeeds if Screen Recording TCC is granted.
  //      Auto-select screen[0] + audio:'loopback' → silent system audio, no UI needed.
  //   2. If TCC denied (getSources throws), still set audio:'loopback' with no video.
  //      Renderer will get a stream — if it has no audio tracks it falls back to mic.
  win.webContents.session.setDisplayMediaRequestHandler((_request, callback) => {
    void (async () => {
      try {
        const sources = await desktopCapturer.getSources({ types: ['screen'] })
        console.log('[main] display: auto-loopback, screen:', sources[0]?.name)
        callback({ video: sources[0], audio: 'loopback' })
      } catch {
        console.log('[main] display: TCC denied — loopback only, no video')
        callback({ audio: 'loopback' })
      }
    })()
  })

  if (isDev) win.webContents.openDevTools()

  if (isDev && process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(`${process.env['ELECTRON_RENDERER_URL']}/capture/`)
  } else {
    win.loadFile(join(__dirname, '../renderer/capture/index.html'))
  }

  return win
}

// ── Audio pipeline: receives PCM from renderer, runs VAD → Whisper → Translate
let isProcessing = false

function handleAudioChunk(raw: unknown) {
  // IPC may deliver typed arrays as Buffer or plain object on some Electron builds
  let pcm: Float32Array
  if (raw instanceof Float32Array) {
    pcm = raw
  } else if (Buffer.isBuffer(raw)) {
    pcm = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4)
  } else {
    // Fallback: treat as plain numeric object
    const vals = Object.values(raw as Record<string, number>)
    pcm = new Float32Array(vals)
  }
  vad.process(pcm)
}

function sendCaption(data: { original: string; translated: string; isFinal: boolean }) {
  try {
    if (overlayWindow && !overlayWindow.isDestroyed() && !overlayWindow.webContents.isDestroyed()) {
      overlayWindow.webContents.send('caption:update', data)
    }
  } catch {
    // Overlay window may have been destroyed
  }
}

async function processSegment(pcm: Float32Array) {
  if (isProcessing) {
    console.log('[pipeline] Skipping segment — still processing previous')
    return
  }
  isProcessing = true
  console.log(`[pipeline] Speech segment received: ${pcm.length} samples (${(pcm.length / 16000).toFixed(2)}s)`)

  try {
    console.log('[pipeline] Transcribing...')
    const result = await whisper.transcribe(pcm, {
      language: settings.get('sourceLanguage')
    })
    console.log('[pipeline] Transcription:', JSON.stringify(result.text))

    if (!result.text.trim()) {
      console.log('[pipeline] Empty transcription, skipping')
      return
    }

    sendCaption({ original: result.text, translated: '', isFinal: false })

    console.log('[pipeline] Translating...')
    const translated = await translator.translate(
      result.text,
      'Chinese',
      (partial) => sendCaption({ original: result.text, translated: partial, isFinal: false })
    )
    console.log('[pipeline] Translation:', JSON.stringify(translated))

    sendCaption({ original: result.text, translated, isFinal: true })
  } catch (err) {
    console.error('[pipeline] Error:', err)
  } finally {
    isProcessing = false
  }
}

// ── Tray ──────────────────────────────────────────────────────────────────
function updateTrayMenu() {
  if (!tray) return

  tray.setContextMenu(Menu.buildFromTemplate([
    {
      label: isRunning ? '⏸ 暂停字幕' : '▶ 开始字幕',
      click: async () => {
        if (isRunning) {
          captureWindow?.webContents.send('capture:stop')
          isRunning = false
        } else {
          captureWindow?.webContents.send('capture:start')
          isRunning = true
        }
        updateTrayMenu()
      }
    },
    { type: 'separator' },
    { label: '退出 LiveSub', click: () => app.quit() }
  ]))

  tray.setToolTip(isRunning ? 'LiveSub — 运行中' : 'LiveSub — 已暂停')
}

function createTray() {
  tray = new Tray(nativeImage.createEmpty())
  tray.setTitle('字幕')
  updateTrayMenu()
}

// ── App bootstrap ─────────────────────────────────────────────────────────
app.whenReady().then(async () => {
  app.setAppUserModelId?.('com.livesub.app')

  settings = new SettingsStore()
  whisper = new WhisperManager()
  translator = new OllamaTranslator(
    settings.get('ollamaHost'),
    settings.get('ollamaModel')
  )
  vad = new VoiceActivityDetector({
    threshold: settings.get('vadThreshold'),
    silenceDurationMs: settings.get('vadSilenceDurationMs')
  })

  // VAD fires when a speech segment is complete
  vad.on('speech', (pcm: Float32Array) => {
    console.log(`[vad] segment: ${(pcm.length / 16000).toFixed(1)}s`)
    processSegment(pcm)
  })

  // IPC: renderer streams PCM chunks here
  let chunkCount = 0
  ipcMain.on('capture:audio-chunk', (_event, chunk: unknown) => {
    chunkCount++
    if (chunkCount === 1) {
      const type = Object.prototype.toString.call(chunk)
      const len = (chunk as { length?: number }).length ?? (chunk as { byteLength?: number }).byteLength ?? '?'
      console.log(`[main] First audio chunk! type=${type} length=${len}`)
    }
    if (chunkCount % 500 === 0) console.log(`[main] Audio chunks: ${chunkCount}`)
    handleAudioChunk(chunk)
  })

  // IPC: overlay click-through toggle
  ipcMain.on('set-ignore-mouse-events', (event, ignore: boolean, opts?: { forward: boolean }) => {
    BrowserWindow.fromWebContents(event.sender)?.setIgnoreMouseEvents(ignore, opts)
  })

  // Load Whisper model
  try {
    await whisper.loadModel(settings.get('whisperModel'))
  } catch (err) {
    console.error('Whisper load failed:', err)
    dialog.showErrorBox('LiveSub', `Whisper 模型加载失败:\n${err}`)
    app.quit()
    return
  }

  overlayWindow = createOverlayWindow()
  captureWindow = createCaptureWindow()

  createTray()

  // Start capture after windows are ready
  captureWindow.webContents.once('did-finish-load', () => {
    console.log('[main] Capture window loaded, sending capture:start')
    captureWindow?.webContents.send('capture:start')
    isRunning = true
    updateTrayMenu()
  })

  overlayWindow.webContents.once('did-finish-load', () => {
    console.log('[main] Overlay window loaded OK')
  })

  captureWindow.webContents.on('did-fail-load', (_e, code, desc, url) => {
    console.error(`[main] Capture window failed to load: ${code} ${desc} ${url}`)
  })

  captureWindow.webContents.on('console-message', (_e, level, msg, line, src) => {
    const tag = ['verbose','info','warn','error'][level] ?? 'log'
    console.log(`[capture:${tag}] ${msg}  (${src}:${line})`)
  })
})

app.on('window-all-closed', () => { /* stay in tray */ })
app.on('before-quit', () => {
  captureWindow?.webContents.send('capture:stop')
})
