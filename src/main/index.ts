import { BundledEngine } from './BundledEngine'
import { LlamaTranslator } from './translation/LlamaTranslator'
import { playExample } from './Example'
import { app, BrowserWindow, Tray, Menu, nativeImage, dialog, shell } from 'electron'
import { join } from 'path'
import { spawn, ChildProcess } from 'child_process'
import { createInterface } from 'node:readline'
import { CaptionPipeline, CaptionEvent } from './pipeline/CaptionPipeline'
import { attachOverlay, home } from './OverlayControls'
import { PcmFrames } from './asr/PcmFrames'

const isDev = !app?.isPackaged

let overlayWindow: BrowserWindow | null = null
let overlayMenu: ReturnType<typeof attachOverlay>
let tray: Tray | null = null
let captureProcess: ChildProcess | null = null
let pipeline: CaptionPipeline | undefined
let translationUnavailable = false

// ── Overlay Window ──────────────────────────────────────────────
function createOverlayWindow(): BrowserWindow {
  const win = new BrowserWindow({
    ...home(),
    acceptFirstMouse: true,
    focusable: false,
    show: false,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    hasShadow: false,
    webPreferences: {
      preload: join(__dirname, '../preload/overlay.js'),
      backgroundThrottling: !verify,
      contextIsolation: true,
      sandbox: false
    }
  })

  overlayMenu = attachOverlay(win, join(app.getPath('userData'), 'overlay.json'))
  if (!verify) win.once('ready-to-show', () => win.showInactive())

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

// Capture starts only after the user selects the live mode.
type State = 'idle' | 'loading' | 'requesting' | 'live' | 'example' | 'stopping'
const status: Record<State, string> = {
  idle: '已暂停',
  loading: '正在加载本地模型…',
  requesting: '正在连接系统声音…',
  live: '正在听英语',
  example: '正在试播示例',
  stopping: '正在停止…'
}
const verify = process.argv.includes('--livesub-self-test')
const bundled = app.isPackaged && process.platform === 'darwin'
const resources = app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources')
let state: State = 'idle'
let session: AbortController | undefined
let engine: BundledEngine | undefined
let stopping = Promise.resolve()
let exiting = false
let showingGuide = false
let sessionPurpose: 'live' | 'example' = 'live'

function changeState(next: State) {
  state = next
  updateTrayMenu()
}

function stop() {
  if (!session) return stopping
  session.abort()
  session = undefined
  captureProcess?.kill('SIGTERM')
  captureProcess = null
  if (!pipeline)
    sendCaption({ segment: -1, original: '', translated: '', isFinal: false, reset: true })
  pipeline?.stop()
  pipeline = undefined
  translationUnavailable = false
  changeState('stopping')
  stopping = (engine?.stop() ?? Promise.resolve()).then(() => {
    if (!exiting) changeState('idle')
  })
  engine = undefined
  return stopping
}

async function soundSettings() {
  try {
    await shell.openExternal(
      'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'
    )
  } catch {
    dialog.showErrorBox(
      '系统录音权限',
      '请打开「系统设置 → 隐私与安全性 → 屏幕与系统录音」，允许 LiveSub。'
    )
  }
}

async function problem(capture: boolean) {
  const retryExample = sessionPurpose === 'example'
  await stop()
  if (exiting || verify) return
  const { response } = await dialog.showMessageBox({
    type: 'warning',
    message: capture ? '没有接收到系统声音' : '本地字幕引擎未能运行',
    detail: capture
      ? '请在「隐私与安全性 → 屏幕与系统录音」中允许 LiveSub。若系统提示重新打开，请按提示操作。然后从菜单栏「字幕」重新开始。'
      : '请重试。如果仍然失败，请将安装包里的 LiveSub 完整拖入「应用程序」后再打开。',
    buttons: capture ? ['打开系统设置', '重试', '稍后'] : ['重试', '稍后'],
    cancelId: capture ? 2 : 1
  })
  if (exiting) return
  if (capture && response === 0) await soundSettings()
  if (response === (capture ? 1 : 0)) void start(capture ? false : retryExample)
}

function startCapture(local: CaptionPipeline, signal: AbortSignal) {
  changeState('requesting')
  const child = spawn(join(resources, 'bin', 'mac-audio-capture'), [], {
    stdio: ['ignore', 'pipe', 'pipe']
  })
  captureProcess = child
  const fail = () => {
    if (!signal.aborted && child === captureProcess) void problem(true)
  }
  child.once('error', fail)
  child.once('close', fail)
  const lines = createInterface({ input: child.stderr })
  lines.on('line', (line) => {
    if (signal.aborted || child !== captureProcess || line !== 'capturing') return
    changeState('live')
    sendCaption({
      segment: -1,
      original: 'LiveSub',
      translated: '字幕已开启，请播放英语视频',
      isFinal: true
    })
  })
  const frames = new PcmFrames()
  child.stdout.on('data', (data: Buffer) => {
    if (!signal.aborted) frames.push(data, (pcm) => local.feedAudio(pcm))
  })
}

function sendCaption(event: CaptionEvent) {
  if (overlayWindow && !overlayWindow.isDestroyed())
    overlayWindow.webContents.send('caption:update', event)
}

function updateTrayMenu() {
  if (!tray || exiting) return
  const idle = state === 'idle'
  const info = translationUnavailable ? '翻译暂不可用，正在显示英文' : status[state]
  tray.setTitle(idle ? '字幕' : state === 'live' ? '字幕 ●' : '字幕…')
  tray.setToolTip('LiveSub · ' + info)
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'LiveSub · ' + info, enabled: false },
      { type: 'separator' },
      {
        label: idle
          ? '开始字幕'
          : state === 'live'
            ? '暂停字幕'
            : state === 'example'
              ? '停止试播'
              : '取消启动',
        enabled: state !== 'stopping',
        click: () => {
          if (idle) void start(false)
          else void stop()
        }
      },
      ...(bundled
        ? [
            {
              label: '试播英语示例',
              enabled: idle,
              click: () => {
                void start(true)
              }
            }
          ]
        : []),
      { type: 'separator' },
      ...overlayMenu(),
      { type: 'separator' },
      {
        label: '打开系统录音权限设置',
        click: () => {
          void soundSettings()
        }
      },
      { label: '退出 LiveSub', accelerator: 'Command+Q', click: () => app.quit() }
    ])
  )
}

async function guide(afterExample = false) {
  if (state !== 'idle' || showingGuide || exiting) return
  showingGuide = true
  try {
    const { response } = await dialog.showMessageBox({
      type: 'info',
      message: afterExample ? '准备好看自己的视频了吗？' : '给正在播放的英语加上中文字幕',
      detail:
        '点击「开始字幕」，按系统提示允许录制系统声音，再播放英语视频。声音和翻译留在这台 Mac 上。\n\n拖动字幕可以换位置。点屏幕顶部的「字幕」可暂停或显示英文原文。',
      buttons: ['开始字幕', afterExample ? '再听一次' : '先听示例（无需权限）', '稍后'],
      defaultId: 0,
      cancelId: 2
    })
    if (response < 2 && !exiting) void start(response === 1)
  } finally {
    showingGuide = false
  }
}

async function start(example: boolean) {
  if (state !== 'idle' || exiting) return
  sessionPurpose = example ? 'example' : 'live'
  session = new AbortController()
  const { signal } = session
  changeState('loading')
  const begin = performance.now()
  // Only show progress for a noticeable cold start. Never feed it into ASR or MT.
  const progress = setTimeout(() => {
    if (state === 'loading' && !verify && !signal.aborted)
      sendCaption({
        segment: -2,
        original: 'LiveSub',
        translated: '正在加载离线字幕…',
        isFinal: false
      })
  }, 600)
  try {
    let llamaUrl = process.env.LIVESUB_LLAMA_URL ?? 'http://127.0.0.1:8080'
    let translator: LlamaTranslator | undefined
    if (bundled) {
      engine = new BundledEngine(resources, () => {
        if (!signal.aborted) void problem(false)
      })
      const connection = await engine.start()
      if (signal.aborted) return
      llamaUrl = connection.url
      translator = new LlamaTranslator(llamaUrl, { apiKey: connection.apiKey, timeoutMs: 4500 })
    }
    const local = new CaptionPipeline({
      llamaUrl,
      translator,
      modelDir: bundled ? undefined : process.env.LIVESUB_ASR_DIR
    })
    pipeline = local
    const finals: string[] = []
    local.on('unavailable', () => {
      if (signal.aborted) return
      translationUnavailable = true
      updateTrayMenu()
    })
    local.on('caption', (event: CaptionEvent) => {
      if (signal.aborted && !event.reset) return
      if (event.translated && translationUnavailable) {
        translationUnavailable = false
        updateTrayMenu()
      }
      if (example && event.isFinal && event.translated) finals.push(event.translated)
      sendCaption(event)
    })
    await local.init()
    if (signal.aborted) return
    clearTimeout(progress)
    if (!verify)
      sendCaption({ segment: -2, original: '', translated: '', isFinal: false, reset: true })
    if (!example) return startCapture(local, signal)
    changeState('example')
    if (verify) console.log('Engine and ASR ready (ms)', Math.round(performance.now() - begin))
    await playExample(join(resources, 'example.wav'), local, signal, verify)
    if (signal.aborted) return
    if (!finals.some((text) => /[一-鿿]/.test(text))) throw new Error('No translated final')
    if (verify) {
      const rendered = await overlayWindow!.webContents.executeJavaScript(
        "document.querySelector('.caption-translated')?.textContent"
      )
      console.log('Sample', JSON.stringify({ finals, rendered }))
      if (
        !rendered ||
        !finals.some((text) => text.includes(rendered)) ||
        !finals.some((text) => text.includes('光合作用'))
      )
        throw new Error('Sample caption mismatch')
    }
    await stop()
    if (verify) {
      console.log('PASS packaged offline playback')
      app.quit()
    } else await guide(true)
  } catch (error) {
    if (signal.aborted && !verify) return
    console.error('[LiveSub]', error)
    if (verify) {
      await stop()
      app.exit(1)
    } else await problem(false)
  } finally {
    clearTimeout(progress)
  }
}

async function boot() {
  overlayWindow = createOverlayWindow()
  await new Promise<void>((resolve, reject) => {
    overlayWindow!.webContents.once('did-finish-load', () => resolve())
    overlayWindow!.webContents.once('did-fail-load', () => reject(new Error('无法打开字幕窗口')))
  })
  if (verify) return start(true)
  tray = new Tray(nativeImage.createEmpty())
  updateTrayMenu()
  if (bundled) await guide()
  else await start(false)
}

app.on('window-all-closed', () => {})
app.on('before-quit', (event) => {
  if (exiting) return
  exiting = true
  event.preventDefault()
  void stop().finally(() => app.quit())
})
process.once('SIGTERM', () => app.quit())
if (!verify && !app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => tray?.popUpContextMenu())
  app
    .whenReady()
    .then(boot)
    .catch((error) => {
      if (!verify) dialog.showErrorBox('LiveSub', String(error))
      console.error(error)
      app.exit(1)
    })
}
