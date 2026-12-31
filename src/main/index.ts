import { BundledEngine } from './BundledEngine'
import { playExample } from './Example'
import { app, BrowserWindow, Tray, Menu, nativeImage, dialog, shell } from 'electron'
import { extname, join, parse } from 'path'
import { spawn } from 'child_process'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'
import { CaptionPipeline, CaptionEvent } from './pipeline/CaptionPipeline'
import { attachOverlay, home, type SourceLanguage } from './OverlayControls'
import { PcmFrames } from './asr/PcmFrames'
import { readSubtitle, saveSubtitle, translateSubtitle } from './SubtitleFile'
import { LlamaTranslator } from './translation/LlamaTranslator'

const isDev = !app?.isPackaged

let overlayWindow: BrowserWindow | null = null
let overlayControls: ReturnType<typeof attachOverlay>
let tray: Tray | null = null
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

  overlayControls = attachOverlay(win, join(app.getPath('userData'), 'overlay.json'))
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
type State = 'idle' | 'loading' | 'requesting' | 'live' | 'example' | 'file' | 'stopping'
const languages = {
  en: { name: '英语', writing: '英文', exampleFile: 'example.wav' },
  ja: { name: '日语', writing: '日文', exampleFile: 'example-ja.wav' }
} satisfies Record<SourceLanguage, { name: string; writing: string; exampleFile: string }>
interface Session {
  controller: AbortController
  example: boolean
  engine?: BundledEngine
  pipeline?: CaptionPipeline
  initializing?: Promise<void>
  playback?: Promise<void>
  stopCapture?: () => Promise<void>
}
interface FileJob {
  controller: AbortController
  status: string
  work?: Promise<unknown>
}
const verify = process.argv.includes('--livesub-self-test')
const bundled = app.isPackaged && process.platform === 'darwin'
const resources = app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources')
let state: State = 'idle'
let session: Session | undefined
let fileJob: FileJob | undefined
let stopping = Promise.resolve()
let exiting = false
let cleanupComplete = false
let showingGuide = false
// A guide or retry response belongs to the session and selection that opened it.
let revision = 0

function selectedLanguage(): SourceLanguage {
  if (verify) return process.argv.includes('--japanese') ? 'ja' : 'en'
  return overlayControls.sourceLanguage
}

async function selectLanguage(language: SourceLanguage) {
  if (exiting || verify || state === 'stopping' || state === 'file' || language === selectedLanguage()) return
  const active = session
  const current = ++revision
  overlayControls.setSourceLanguage(language)
  if (!active) {
    updateTrayMenu()
    return
  }
  await stop()
  if (current === revision) void start(active.example)
}

function changeState(next: State) {
  state = next
  updateTrayMenu()
}

function stop() {
  if (fileJob) {
    fileJob.controller.abort()
    fileJob.status = '正在取消字幕文件翻译…'
    updateTrayMenu()
    // The job owns engine shutdown and removal of any staged output. A native
    // picker has no pending work and may stay open until the app quits.
    return fileJob.work?.then(() => {}, () => {}) ?? Promise.resolve()
  }
  const active = session
  if (!active) return stopping
  session = undefined
  active.controller.abort()
  sendCaption({ segment: -1, original: '', translated: '', isFinal: false, reset: true })
  translationUnavailable = false
  changeState('stopping')
  const captureStopped = active.stopCapture?.()
  active.pipeline?.stop()
  stopping = Promise.all([
    captureStopped,
    active.engine?.stop(),
    active.initializing?.catch(() => {}),
    active.playback?.catch(() => {})
  ]).then(() => {
    if (!exiting) changeState('idle')
  })
  return stopping
}

function fileProgress(job: FileJob, status: string) {
  if (job.controller.signal.aborted) return
  job.status = status
  updateTrayMenu()
}

async function runFileTranslation(path: string, language: SourceLanguage, job: FileJob) {
  const { signal } = job.controller
  const file = await readSubtitle(path, signal)
  signal.throwIfAborted()
  fileProgress(job, '正在加载本地翻译模型…')
  const engine = new BundledEngine(resources, () => {
    job.controller.abort(new Error('本地翻译服务意外停止。'))
  })
  let stopped: Promise<void> | undefined
  const shutdown = () => (stopped ??= engine.stop())
  const interrupt = () => {
    void shutdown().catch(() => {})
  }
  signal.addEventListener('abort', interrupt, { once: true })
  try {
    const { url, apiKey } = await engine.start()
    signal.throwIfAborted()
    const translator = new LlamaTranslator(url, {
      apiKey,
      sourceLanguage: language,
      system: `将一条${languages[language].name}字幕译成简体中文。只输出该条字幕的忠实译文，保留数字、否定、专名及行内标签。不要添加编号、时间戳、空行或解释。`,
      maxTokens: 256,
      timeoutMs: 15_000
    })
    const report = (done: number, total: number) => fileProgress(job, `正在翻译字幕文件 ${done}/${total}`)
    return await translateSubtitle(
      file,
      (text, request) => translator.translate(text, undefined, request),
      signal,
      report
    )
  } finally {
    signal.removeEventListener('abort', interrupt)
    await shutdown()
  }
}

async function translateLocalSubtitle() {
  if (!bundled || state !== 'idle' || exiting) return
  revision++
  const language = selectedLanguage()
  const job: FileJob = { controller: new AbortController(), status: '选择要翻译的字幕文件…' }
  fileJob = job
  const { signal } = job.controller
  changeState('file')
  try {
    const input = await dialog.showOpenDialog({
      title: `选择${languages[language].name}字幕文件`,
      properties: ['openFile'],
      filters: [{ name: 'UTF-8 字幕文件', extensions: ['srt', 'vtt'] }]
    })
    if (input.canceled || !input.filePaths[0] || signal.aborted) return
    const source = input.filePaths[0]
    const task = runFileTranslation(source, language, job)
    job.work = task
    const result = await task
    job.work = undefined
    if (signal.aborted) return

    const { dir, name, ext } = parse(source)
    fileProgress(job, '选择中文字幕文件的保存位置…')
    while (!signal.aborted) {
      const target = await dialog.showSaveDialog({
        title: '另存简体中文字幕',
        buttonLabel: '保存新文件',
        defaultPath: join(dir, `${name}.zh-Hans${ext.toLowerCase()}`),
        filters: [{ name: '字幕文件', extensions: [ext.slice(1).toLowerCase()] }]
      })
      if (target.canceled || !target.filePath || signal.aborted) return
      if (extname(target.filePath).toLowerCase() !== ext.toLowerCase()) {
        dialog.showErrorBox('无法保存字幕', `请使用 ${ext.toLowerCase()} 扩展名。`)
        continue
      }
      try {
        job.work = saveSubtitle(target.filePath, result.text, signal)
        await job.work
      } catch (error) {
        if (signal.aborted) return
        const code = (error as NodeJS.ErrnoException).code
        if (code === 'EEXIST') {
          dialog.showErrorBox('无法保存字幕', '该文件已存在。请选择新的文件名。')
        } else if (code && ['EACCES', 'EPERM', 'ENOTSUP', 'EROFS', 'ENOENT', 'ENOSPC', 'EDQUOT'].includes(code)) {
          dialog.showErrorBox('无法保存字幕', `此位置无法写入新文件（${code}）。请选择其他文件夹。`)
        } else throw error
        continue
      } finally {
        job.work = undefined
      }
      if (!signal.aborted) {
        await dialog.showMessageBox({
          type: 'info',
          message: '中文字幕已保存',
          detail: `共 ${result.total} 条，${result.untranslated} 条保留原文。\n${target.filePath}`
        })
      }
      return
    }
  } catch (error) {
    const failure = signal.aborted ? signal.reason : error
    if (!exiting && !(failure instanceof DOMException && failure.name === 'AbortError')) {
      dialog.showErrorBox('字幕文件翻译未完成', failure instanceof Error ? failure.message : String(failure))
    }
  } finally {
    fileJob = undefined
    if (!exiting) changeState('idle')
  }
}

async function soundSettings() {
  try {
    await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture')
  } catch {
    dialog.showErrorBox('系统录音权限', '请打开「系统设置 → 隐私与安全性 → 屏幕与系统录音」，允许 LiveSub。')
  }
}

async function problem(capture: boolean) {
  const active = session
  if (!active) return
  const current = revision
  await stop()
  if (exiting || current !== revision) return
  if (verify) {
    console.error('[LiveSub] Local engine failed during self-test')
    app.exit(1)
    return
  }
  const { name } = languages[selectedLanguage()]
  const { response } = await dialog.showMessageBox({
    type: 'warning',
    message: capture ? '没有接收到系统声音' : '本地字幕引擎未能运行',
    detail: capture
      ? '请在「隐私与安全性 → 屏幕与系统录音」中允许 LiveSub。若系统提示重新打开，请按提示操作。然后从菜单栏「字幕」重新开始。'
      : `请重试${name}字幕。如果仍然失败，请将安装包里的 LiveSub 完整拖入「应用程序」后再打开。`,
    buttons: capture ? ['打开系统设置', '重试', '稍后'] : ['重试', '稍后'],
    cancelId: capture ? 2 : 1
  })
  if (exiting || current !== revision) return
  if (capture && response === 0) await soundSettings()
  if (response === (capture ? 1 : 0)) void start(active.example)
}

function startCapture(active: Session, local: CaptionPipeline, language: SourceLanguage) {
  const { signal } = active.controller
  changeState('requesting')
  const child = spawn(join(resources, 'bin', 'mac-audio-capture'), [], {
    stdio: ['ignore', 'pipe', 'pipe']
  })
  const closed = new Promise<void>((resolve) => child.once('close', () => resolve()))
  active.stopCapture = async () => {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return closed
    child.kill('SIGTERM')
    const timer = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    }, 2000)
    try {
      await closed
    } finally {
      clearTimeout(timer)
    }
  }
  const fail = () => {
    if (!signal.aborted) void problem(true)
  }
  child.once('error', fail)
  child.once('close', fail)
  const lines = createInterface({ input: child.stderr })
  lines.on('line', (line) => {
    if (signal.aborted || line !== 'capturing') return
    changeState('live')
    sendCaption({
      segment: -1,
      original: 'LiveSub',
      translated: `字幕已开启，请播放${languages[language].name}视频`,
      isFinal: true
    })
  })
  const frames = new PcmFrames()
  child.stdout.on('data', (data: Buffer) => {
    if (signal.aborted) return
    frames.push(data, (pcm) => {
      if (!signal.aborted) local.feedAudio(pcm)
    })
  })
}

function sendCaption(event: CaptionEvent) {
  if (overlayWindow && !overlayWindow.isDestroyed()) overlayWindow.webContents.send('caption:update', event)
}

function waitForExampleCaption(pipeline: CaptionPipeline, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer)
      pipeline.off('caption', onCaption)
      signal.removeEventListener('abort', onAbort)
    }
    const onCaption = ({ isFinal, translated }: CaptionEvent) => {
      if (!isFinal || !/[一-鿿]/.test(translated)) return
      cleanup()
      resolve()
    }
    const onAbort = () => {
      cleanup()
      reject(signal.reason)
    }
    const timer = setTimeout(() => {
      cleanup()
      reject(new Error('No translated final'))
    }, 6000)
    pipeline.on('caption', onCaption)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

function updateTrayMenu() {
  if (!tray || exiting) return
  const idle = state === 'idle'
  const language = selectedLanguage()
  const { name, writing } = languages[language]
  const status: Record<State, string> = {
    idle: '已暂停',
    loading: `正在加载${name}字幕模型…`,
    requesting: '正在连接系统声音…',
    live: `正在听${name}`,
    example: `正在试播${name}示例`,
    file: fileJob?.status ?? '正在翻译字幕文件…',
    stopping: '正在停止…'
  }
  const info = translationUnavailable ? `翻译暂不可用，正在显示${writing}` : status[state]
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
              : state === 'file'
                ? '取消文件翻译'
                : '取消启动',
        enabled: state !== 'stopping' && !fileJob?.controller.signal.aborted,
        click: () => {
          if (idle) void start(false)
          else void stop()
        }
      },
      ...(bundled
        ? [
            {
              label: `试播${name}示例`,
              enabled: idle,
              click: () => {
                void start(true)
              }
            },
            {
              label: '翻译本地字幕文件…',
              enabled: idle,
              click: translateLocalSubtitle
            }
          ]
        : []),
      { type: 'separator' },
      {
        label: '视频语言',
        enabled: state !== 'stopping' && state !== 'file',
        submenu: (['en', 'ja'] as const).map((option) => ({
          label: languages[option].name,
          type: 'radio' as const,
          checked: language === option,
          click: () => {
            void selectLanguage(option)
          }
        }))
      },
      ...overlayControls.menu(writing),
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
    while (state === 'idle' && !exiting) {
      const current = revision
      const language = selectedLanguage()
      const other = language === 'en' ? 'ja' : 'en'
      const { name, writing } = languages[language]
      const { response } = await dialog.showMessageBox({
        type: 'info',
        message: afterExample ? `准备好看自己的${name}视频了吗？` : `给正在播放的${name}加上中文字幕`,
        detail: `点击「开始字幕」，按系统提示允许录制系统声音，再播放${name}视频。声音和翻译留在这台 Mac 上。\n\n拖动字幕可以换位置。点屏幕顶部的「字幕」可暂停或显示${writing}原文。`,
        buttons: [
          '开始字幕',
          afterExample ? `再听一次${name}示例` : `试播${name}示例（无需权限）`,
          `切换到${languages[other].name}`,
          '稍后'
        ],
        defaultId: 0,
        cancelId: 3
      })
      if (exiting || state !== 'idle') return
      if (current !== revision) continue
      if (response === 2) {
        await selectLanguage(other)
        afterExample = false
        continue
      }
      if (response < 2) void start(response === 1)
      return
    }
  } finally {
    showingGuide = false
  }
}

async function start(example: boolean) {
  if (state !== 'idle' || exiting) return
  const current = ++revision
  const language = selectedLanguage()
  const active: Session = { controller: new AbortController(), example }
  session = active
  const { signal } = active.controller
  changeState('loading')
  const begin = performance.now()
  // Only show progress for a noticeable cold start. Never feed it into ASR or MT.
  const progress = setTimeout(() => {
    if (state === 'loading' && !verify && !signal.aborted)
      sendCaption({
        segment: -2,
        original: 'LiveSub',
        translated: `正在加载${languages[language].name}离线字幕…`,
        isFinal: false
      })
  }, 600)
  try {
    let llamaUrl = process.env.LIVESUB_LLAMA_URL ?? 'http://127.0.0.1:8080'
    let llamaApiKey: string | undefined
    if (bundled) {
      active.engine = new BundledEngine(resources, () => {
        if (!signal.aborted) void problem(false)
      })
      const connection = await active.engine.start()
      if (signal.aborted) return
      llamaUrl = connection.url
      llamaApiKey = connection.apiKey
    }
    const local = new CaptionPipeline({
      llamaUrl,
      llamaApiKey,
      sourceLanguage: language,
      modelDir: app.isPackaged
        ? undefined
        : process.env[language === 'ja' ? 'LIVESUB_JA_ASR_DIR' : 'LIVESUB_ASR_DIR']
    })
    active.pipeline = local
    const finals: string[] = []
    local.on('unavailable', () => {
      if (signal.aborted) return
      translationUnavailable = true
      updateTrayMenu()
    })
    local.on('recognition-error', (error: unknown) => {
      if (signal.aborted) return
      console.error('[LiveSub] Speech recognition failed', error)
      void problem(false)
    })
    local.on('caption', (event: CaptionEvent) => {
      if (signal.aborted) return
      if (event.translated && translationUnavailable) {
        translationUnavailable = false
        updateTrayMenu()
      }
      if (example && event.isFinal && event.translated) finals.push(event.translated)
      sendCaption(event)
    })
    active.initializing = local.init()
    await active.initializing
    active.initializing = undefined
    if (signal.aborted) return
    clearTimeout(progress)
    if (!verify) sendCaption({ segment: -2, original: '', translated: '', isFinal: false, reset: true })
    if (!example) return startCapture(active, local, language)
    changeState('example')
    if (verify) console.log('Engine and ASR ready (ms)', Math.round(performance.now() - begin))
    active.playback = playExample(join(resources, languages[language].exampleFile), local, signal, verify)
    await active.playback
    active.playback = undefined
    if (signal.aborted) return
    const late = !finals.some((text) => /[一-鿿]/.test(text))
    if (late) await waitForExampleCaption(local, signal)
    if (signal.aborted) return
    if (verify) {
      const readRendered = () =>
        overlayWindow!.webContents.executeJavaScript("document.querySelector('.caption-translated')?.textContent")
      const matchesFinal = (value: unknown) =>
        typeof value === 'string' && /[一-鿿]/.test(value) && finals.some((text) => text.includes(value))
      let rendered = await readRendered()
      if (late) {
        const deadline = performance.now() + 1000
        while (!signal.aborted && !matchesFinal(rendered) && performance.now() < deadline) {
          await sleep(25, undefined, { signal })
          rendered = await readRendered()
        }
      }
      if (signal.aborted) return
      console.log('Sample', JSON.stringify({ finals, rendered }))
      const translatedExpected =
        language === 'ja'
          ? finals.some((text) => text.includes('咖喱') && /肉|蔬菜/.test(text))
          : finals.some((text) => text.includes('光合作用'))
      if (!matchesFinal(rendered) || !translatedExpected) throw new Error('Sample caption mismatch')
    }
    await stop()
    if (verify) {
      console.log('PASS packaged offline playback')
      app.quit()
    } else if (current === revision) await guide(true)
  } catch (error) {
    if (signal.aborted) return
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
  if (cleanupComplete) return
  event.preventDefault()
  if (exiting) return
  exiting = true
  void stop().finally(() => {
    cleanupComplete = true
    app.quit()
  })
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
