import {
  app, BrowserWindow, ipcMain, screen,
  Tray, Menu, nativeImage, dialog
} from 'electron'
import { join } from 'path'
import { spawn, ChildProcess } from 'child_process'
import { existsSync } from 'fs'
import { CaptionPipeline, CaptionEvent } from './pipeline/CaptionPipeline'
import { PcmFrames } from './asr/PcmFrames'

const isDev = !app?.isPackaged

let overlayWindow: BrowserWindow | null = null
let tray: Tray | null = null
let captureProcess: ChildProcess | null = null
let pipeline: CaptionPipeline
let isRunning = false
let translationUnavailable = false

// ── Overlay Window ──────────────────────────────────────────────
function createOverlayWindow(): BrowserWindow {
  const { width: sw, height: sh } = screen.getPrimaryDisplay().size
  const overlayWidth = Math.min(sw - 40, 1100)
  const overlayHeight = 160

  const win = new BrowserWindow({
    width: overlayWidth,
    height: overlayHeight,
    x: Math.round((sw - overlayWidth) / 2),
    y: sh - overlayHeight - 120,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    hasShadow: false,
    focusable: true,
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

// ── Native Audio Capture (ScreenCaptureKit) ─────────────────────
function getCaptureBinaryPath(): string {
  if (app?.isPackaged) return join(process.resourcesPath, 'bin', 'mac-audio-capture')
  return join(app?.getAppPath() ?? process.cwd(), 'resources', 'bin', 'mac-audio-capture')
}

function startCapture() {
  const binPath = getCaptureBinaryPath()
  if (!existsSync(binPath)) {
    console.error('[capture] Binary not found:', binPath)
    return
  }

  console.log('[capture] Starting system audio capture')
  const child = spawn(binPath, [], { stdio: ['ignore', 'pipe', 'pipe'] })
  captureProcess = child
  child.on('error', err => console.error('[capture] Start failed:', err.message))

  captureProcess.stderr?.on('data', (data: Buffer) => {
    const msg = data.toString().trim()
    if (msg) console.log(`[capture] ${msg}`)
  })

  // stdout: raw Float32 LE, 16kHz, mono
  const frames = new PcmFrames()
  child.stdout?.on('data', (data: Buffer) => {
    if (child === captureProcess) frames.push(data, pcm => pipeline.feedAudio(pcm))
  })

  child.on('close', (code) => {
    if (child !== captureProcess) return
    pipeline.reset()
    console.log(`[capture] Exited (code ${code})`)
    captureProcess = null
    isRunning = false
    updateTrayMenu()
  })
}

function stopCapture() {
  captureProcess?.kill('SIGTERM')
  captureProcess = null
  translationUnavailable = false
  pipeline?.reset()
}

// ── Caption → Overlay ───────────────────────────────────────────
function sendCaption(event: CaptionEvent) {
  try {
    if (overlayWindow && !overlayWindow.isDestroyed()) {
      overlayWindow.webContents.send('caption:update', event)
    }
  } catch { /* window destroyed */ }
}

// ── Tray ────────────────────────────────────────────────────────
function updateTrayMenu() {
  if (!tray) return
  tray.setContextMenu(Menu.buildFromTemplate([
    {
      label: isRunning ? '⏸ 暂停字幕' : '▶ 开始字幕',
      click: () => {
        if (isRunning) { stopCapture(); isRunning = false }
        else { startCapture(); isRunning = captureProcess !== null }
        updateTrayMenu()
      }
    },
    { type: 'separator' },
    { label: '退出 LiveSub', click: () => app.quit() }
  ]))
  tray.setToolTip(isRunning ? 'LiveSub — 运行中' : 'LiveSub — 已暂停')
}

// ── App Bootstrap ───────────────────────────────────────────────
app.whenReady().then(async () => {
  app.setAppUserModelId?.('com.livesub.app')

  try {
    pipeline = new CaptionPipeline({
      llamaUrl: process.env.LIVESUB_LLAMA_URL ?? 'http://127.0.0.1:8080',
      modelDir: process.env.LIVESUB_ASR_DIR
    })
  } catch (error) {
    dialog.showErrorBox('LiveSub', String(error))
    app.quit()
    return
  }
  pipeline.on('unavailable', () => {
    translationUnavailable = true
    console.warn('[translation] Local llama-server unavailable. Showing source subtitles.')
    tray?.setToolTip('LiveSub — 翻译不可用，暂时显示原文')
  })

  pipeline.on('caption', (event: CaptionEvent) => {
    if (translationUnavailable && event.translated) {
      translationUnavailable = false
      updateTrayMenu()
    }
    sendCaption(event)
  })

  // IPC
  ipcMain.on('set-ignore-mouse-events', (event, ignore: boolean, opts?: { forward: boolean }) => {
    BrowserWindow.fromWebContents(event.sender)?.setIgnoreMouseEvents(ignore, opts)
  })

  // Initialize models
  try {
    await pipeline.init()
  } catch (err) {
    console.error('Init failed:', err)
    dialog.showErrorBox('LiveSub', `初始化失败:\n${err}`)
    app.quit()
    return
  }

  // Create UI
  overlayWindow = createOverlayWindow()
  tray = new Tray(nativeImage.createEmpty())
  tray.setTitle('字幕')

  // Start
  startCapture()
  isRunning = captureProcess !== null
  updateTrayMenu()

  overlayWindow.webContents.once('did-finish-load', () => {
    console.log('[main] Overlay ready')
  })
})

app.on('window-all-closed', () => { /* stay in tray */ })
app.on('before-quit', () => {
  stopCapture()
  pipeline?.stop()
})
