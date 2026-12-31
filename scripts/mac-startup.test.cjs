// Model Finder startup and the capture helper protocol without a microphone,
// TCC changes, or running Electron. Real packaged playback is checked separately.
const test = require('node:test')
const assert = require('node:assert/strict')
const { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { EventEmitter } = require('node:events')
const { PassThrough } = require('node:stream')
const { setImmediate: tick, setTimeout: sleep } = require('node:timers/promises')
const ts = require('typescript')

function transpile(file) {
  return ts.transpileModule(readFileSync(join(__dirname, '../src/main', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText
}
const code = transpile('index.ts')
const controls = transpile('OverlayControls.ts')
const subtitle = {}
new Function('require', 'exports', transpile('SubtitleFile.ts'))(require, subtitle)

function deferred() {
  let resolve, reject
  const promise = new Promise((finish, fail) => {
    resolve = finish
    reject = fail
  })
  return { promise, resolve, reject }
}

async function launch(responses = [], options = {}) {
  const events = []
  const captures = []
  const pipelines = []
  const dialogs = []
  const openDialogs = []
  const saveDialogs = []
  const errors = []
  const requests = []
  const status = []
  const captions = []
  const preferences = []
  const overlayMessages = []
  const logs = []
  let saved = options.preferences
  function quit() {
    let prevented = false
    app.emit('before-quit', {
      preventDefault: () => {
        prevented = true
      }
    })
    if (!prevented) events.push('quit')
  }
  const app = Object.assign(new EventEmitter(), {
    isPackaged: options.packaged ?? true,
    requestSingleInstanceLock: () => true,
    whenReady: () => Promise.resolve(),
    getPath: () => '/fake',
    getAppPath: () => '/Development',
    quit,
    exit: (code) => events.push(`exit ${code}`)
  })
  let menu, rendered, bounds, engineExit
  let renderReads = 0
  const ipcMain = new EventEmitter()
  const display = { workArea: { x: 0, y: 0, width: 1100, height: 800 } }
  const screen = Object.assign(new EventEmitter(), {
    getPrimaryDisplay: () => display,
    getDisplayNearestPoint: () => display
  })
  class Tray {
    setTitle() {}
    setToolTip(value) {
      status.push(value)
    }
    setContextMenu(items) {
      menu = items
    }
  }
  class Window extends EventEmitter {
    constructor() {
      super()
      this.webContents = Object.assign(new EventEmitter(), {
        mainFrame: {},
        send: (channel, payload) => {
          if (channel !== 'caption:update') {
            overlayMessages.push({ channel, payload })
            return
          }
          captions.push(payload)
          rendered = payload.translated || undefined
          if (rendered) events.push(rendered)
        },
        executeJavaScript: async () => {
          renderReads++
          if (options.missingRender || renderReads <= options.hiddenRenderReads) return undefined
          return rendered
        }
      })
    }
    setBounds(next) {
      bounds = next
    }
    getBounds() {
      return bounds
    }
    setIgnoreMouseEvents() {}
    setAlwaysOnTop() {}
    setVisibleOnAllWorkspaces() {}
    isDestroyed() {
      return false
    }
    loadFile() {
      queueMicrotask(() => {
        ipcMain.emit(
          'overlay:control',
          {
            sender: this.webContents,
            senderFrame: this.webContents.mainFrame
          },
          'ready'
        )
        this.webContents.emit('did-finish-load')
      })
    }
  }
  class Engine {
    constructor(_, onExit) {
      engineExit = onExit
    }
    async start() {
      events.push('loading')
      return { url: 'http://127.0.0.1:8888', apiKey: 'test' }
    }
    async stop() {
      await options.waitForEngine?.()
      events.push('unloaded')
    }
  }
  class Translator {
    constructor(url, config) {
      this.url = url
      this.config = config
    }
    translate(text, onText, signal) {
      requests.push({ url: this.url, config: this.config, text, onText, signal })
      return options.translate(text, signal)
    }
  }
  class Pipeline extends EventEmitter {
    constructor(config) {
      super()
      this.config = config
      pipelines.push(this)
    }
    async init() {
      await options.waitForASR?.(this.config.sourceLanguage)
      events.push('ready')
    }
    stop() {
      events.push('stop')
      this.emit('caption', { reset: true })
    }
  }
  const modules = {
    electron: {
      app,
      Tray,
      BrowserWindow: Window,
      ipcMain,
      screen,
      nativeImage: { createEmpty: () => null },
      Menu: { buildFromTemplate: (items) => items },
      shell: { openExternal: async (url) => events.push(url) },
      dialog: {
        showOpenDialog: async (dialog) => {
          openDialogs.push(dialog)
          const file = await options.input
          return { canceled: !file, filePaths: file ? [file] : [] }
        },
        showSaveDialog: async (dialog) => {
          saveDialogs.push(dialog)
          events.push('save')
          const filePath = await options.targets?.shift()
          return { canceled: !filePath, filePath }
        },
        showErrorBox: (title, message) => errors.push({ title, message }),
        showMessageBox: async (dialog) => {
          dialogs.push(dialog)
          events.push(dialog.message)
          return { response: (await responses.shift()) ?? dialog.cancelId }
        }
      }
    },
    './BundledEngine': { BundledEngine: Engine },
    './translation/LlamaTranslator': { LlamaTranslator: Translator },
    './SubtitleFile': subtitle,
    './pipeline/CaptionPipeline': { CaptionPipeline: Pipeline },
    './OverlayControls': {},
    './asr/PcmFrames': { PcmFrames: class {} },
    './Example': {
      playExample: async (path, pipeline, signal, silent) => {
        events.push(`demo ${path}${silent ? ' (silent)' : ''}`)
        await options.waitForPlayback?.(path, signal)
        if (options.delayFinal?.(path)) return
        const translated = pipeline.config.sourceLanguage === 'ja' ? '咖喱是用肉和蔬菜煮成的。' : '光合作用'
        pipeline.emit('caption', { translated, isFinal: true })
      }
    },
    child_process: {
      spawn: (binary) => {
        assert.equal(
          binary,
          `${app.isPackaged ? '/Resources' : '/Development/resources'}/bin/mac-audio-capture`
        )
        events.push('capture')
        const helper = Object.assign(new EventEmitter(), {
          pid: captures.length + 1,
          exitCode: null,
          signalCode: null,
          stderr: new PassThrough(),
          stdout: new PassThrough(),
          kill: (signal) => {
            events.push('terminate')
            if (!options.holdCapture) queueMicrotask(() => helper.close(null, signal))
            return true
          },
          close: (code, signal = null) => {
            helper.exitCode = code
            helper.signalCode = signal
            helper.stdout.end()
            helper.stderr.end()
            helper.emit('close', code, signal)
          }
        })
        captures.push(helper)
        return helper
      }
    }
  }
  const processStub = Object.assign(new EventEmitter(), {
    argv: options.args ?? [],
    env: options.env ?? {},
    platform: 'darwin',
    resourcesPath: '/Resources'
  })
  new Function('require', 'exports', controls)((name) => {
    if (name !== 'node:fs') return modules[name] ?? require(name)
    return {
      readFileSync: () => {
        if (!saved) throw new Error('file does not exist')
        return JSON.stringify(saved)
      },
      writeFileSync: (_, content) => {
        saved = JSON.parse(content)
        preferences.push(saved)
      }
    }
  }, modules['./OverlayControls'])
  new Function('require', 'exports', 'process', '__dirname', 'console', code)(
    (name) => modules[name] ?? require(name),
    {},
    processStub,
    '/app/out/main',
    { error: (...args) => logs.push(args), log: (...args) => logs.push(args) }
  )
  await tick()
  function item(...labels) {
    let items = menu
    let result
    for (const label of labels) {
      result = items.find((entry) => entry.label === label)
      assert.ok(result, label)
      items = result.submenu
    }
    return result
  }
  return {
    events,
    captions,
    captures,
    dialogs,
    openDialogs,
    saveDialogs,
    errors,
    requests,
    status,
    engineExit: () => engineExit(),
    preferences,
    pipelines,
    overlayMessages,
    logs,
    item,
    get helper() {
      return captures.at(-1)
    },
    get bounds() {
      return bounds
    },
    click: async (...labels) => {
      const entry = item(...labels)
      assert.notEqual(entry.enabled, false, labels.join(' / '))
      if (entry.type === 'checkbox') entry.checked = !entry.checked
      entry.click(entry)
      await tick()
    }
  }
}

test('choosing Later leaves capture and models off, demo returns to the guide without recording', async () => {
  const ui = await launch([3, 3])
  assert.equal(ui.events.length, 1)
  await ui.click('试播英语示例')
  assert.ok(ui.events.includes('demo /Resources/example.wav') && ui.events.includes('unloaded'))
  assert.equal(ui.helper, undefined)
  assert.match(ui.events.at(-1), /自己的英语视频/)
})
test('only a ready helper enables live status and pausing releases both subprocesses', async () => {
  const ui = await launch([0])
  assert.deepEqual(ui.events.slice(-3), ['loading', 'ready', 'capture'])
  assert.deepEqual(ui.pipelines[0].config, {
    sourceLanguage: 'en',
    llamaUrl: 'http://127.0.0.1:8888',
    llamaApiKey: 'test',
    modelDir: undefined
  })
  assert.ok(!ui.events.some((s) => s.includes('字幕已开启')))
  ui.helper.stderr.write('capturing\n')
  assert.match(ui.events.at(-1), /字幕已开启/)
  await ui.click('暂停字幕')
  assert.deepEqual(ui.events.slice(-3), ['terminate', 'stop', 'unloaded'])
  assert.equal(ui.captions.at(-1).reset, true)
})
test('permission failure offers settings and retry starts a fresh capture', async () => {
  const ui = await launch([0, 0, 1])
  ui.helper.close(1)
  await tick()
  assert.match(ui.events.at(-1), /Privacy_ScreenCapture/)
  await ui.click('开始字幕')
  const old = ui.helper
  old.close(1)
  await tick()
  assert.notEqual(old, ui.helper)
  assert.equal(ui.events.filter((e) => e === 'capture').length, 3)
  await ui.click('取消启动')
})

test('the guide switches to Japanese and offers both immediate start and permission-free Japanese playback', async () => {
  const ui = await launch([2, 1, 3], { env: { LIVESUB_JA_ASR_DIR: '/DeveloperOverride' } })
  assert.deepEqual(ui.dialogs[0].buttons, ['开始字幕', '试播英语示例（无需权限）', '切换到日语', '稍后'])
  assert.deepEqual(ui.dialogs[1].buttons, ['开始字幕', '试播日语示例（无需权限）', '切换到英语', '稍后'])
  assert.match(ui.dialogs[1].detail, /日语视频.*日文原文/s)
  assert.ok(ui.events.includes('demo /Resources/example-ja.wav'))
  assert.ok(ui.events.includes('咖喱是用肉和蔬菜煮成的。'))
  assert.match(ui.events.at(-1), /自己的日语视频/)
  assert.equal(ui.pipelines[0].config.sourceLanguage, 'ja')
  assert.equal(ui.pipelines[0].config.modelDir, undefined)
  assert.equal(ui.item('视频语言', '日语').checked, true)
  assert.equal(ui.captures.length, 0)
  assert.equal(ui.events.filter((event) => event === 'unloaded').length, 1)
})

test('language selection preserves the original-caption and position preferences across launches', async () => {
  const position = { x: 12, y: 34 }
  const ui = await launch([], { preferences: { english: true, position } })
  assert.equal(ui.item('视频语言', '英语').checked, true)
  await ui.click('视频语言', '日语')
  assert.equal(ui.item('视频语言', '英语').checked, false)
  assert.equal(ui.item('显示日文原文').checked, true)
  assert.deepEqual(ui.preferences.at(-1), { sourceLanguage: 'ja', english: true, position })
  assert.equal(ui.bounds.x, position.x)
  assert.equal(ui.bounds.y, position.y)
  await ui.click('显示日文原文')
  assert.deepEqual(ui.overlayMessages, [
    { channel: 'overlay:english', payload: true },
    { channel: 'overlay:english', payload: false }
  ])
  const next = await launch([], { preferences: ui.preferences.at(-1) })
  assert.equal(next.item('视频语言', '日语').checked, true)
  assert.equal(next.item('显示日文原文').checked, false)
  await next.click('试播日语示例')
  assert.ok(next.events.includes('demo /Resources/example-ja.wav'))
  assert.equal(next.helper, undefined)
})

test('switching live language waits for both old processes and ignores late captions or failures', async () => {
  const engine = deferred()
  const ui = await launch([0], { holdCapture: true, waitForEngine: () => engine.promise })
  const first = ui.helper
  first.stderr.write('capturing\n')
  ui.pipelines[0].emit('caption', { translated: '旧字幕' })
  await ui.click('视频语言', '日语')
  assert.equal(ui.helper, first)
  assert.equal(ui.captions.at(-1).reset, true)
  engine.resolve()
  await tick()
  assert.equal(ui.pipelines.length, 1, 'the old capture process must exit')
  first.close(null, 'SIGTERM')
  await tick()
  assert.notEqual(ui.helper, first)
  assert.equal(ui.pipelines[1].config.sourceLanguage, 'ja')
  assert.ok(ui.events.indexOf('unloaded') < ui.events.lastIndexOf('loading'))
  ui.helper.stderr.write('capturing\n')
  assert.match(ui.events.at(-1), /播放日语视频/)
  const count = ui.captions.length
  ui.pipelines[0].emit('caption', { translated: '已经过期的字幕' })
  ui.pipelines[0].emit('caption', { reset: true })
  ui.pipelines[0].emit('recognition-error', new Error('old model failed'))
  assert.equal(ui.captions.length, count)
  assert.equal(ui.dialogs.length, 1)
  ui.pipelines[1].emit('unavailable')
  assert.match(ui.item('LiveSub · 翻译暂不可用，正在显示日文').label, /日文/)
  await ui.click('暂停字幕')
  ui.helper.close(null, 'SIGTERM')
  await tick()
})

test('switching during ASR startup ignores the cancelled initialization error and does not start another capture early', async () => {
  const oldASR = deferred()
  const engine = deferred()
  const ui = await launch([0], {
    waitForASR: (language) => (language === 'en' ? oldASR.promise : undefined),
    waitForEngine: () => engine.promise
  })
  assert.equal(ui.pipelines.length, 1)
  await ui.click('视频语言', '日语')
  assert.equal(ui.pipelines.length, 1)
  assert.equal(ui.helper, undefined)
  oldASR.reject(new Error('cancelled'))
  await tick()
  assert.equal(ui.pipelines.length, 1, 'the old translation process must finish unloading')
  engine.resolve()
  await tick()
  assert.equal(ui.pipelines[1].config.sourceLanguage, 'ja')
  assert.equal(ui.captures.length, 1)
  assert.equal(ui.dialogs.length, 1)
  assert.deepEqual(ui.logs, [])
  await ui.click('取消启动')
})

test('a retry response from an old error dialog does not start capture after the language changes', async () => {
  const retry = deferred()
  const ui = await launch([0, retry.promise])
  ui.pipelines[0].emit('recognition-error', new Error('old recognizer failed'))
  await tick()
  assert.equal(ui.dialogs.at(-1).type, 'warning')
  await ui.click('视频语言', '日语')
  retry.resolve(0)
  await tick()
  assert.equal(ui.captures.length, 1)
  assert.ok(ui.item('开始字幕'))
})

test('switching language stops the original playback and plays the other example without capture', async () => {
  const ui = await launch([1, 3], {
    preferences: { sourceLanguage: 'ja' },
    waitForPlayback: (path, signal) =>
      path.endsWith('example-ja.wav')
        ? new Promise((_, fail) =>
            signal.addEventListener('abort', () => fail(signal.reason), { once: true })
          )
        : undefined
  })
  assert.ok(ui.events.includes('demo /Resources/example-ja.wav'))
  await ui.click('视频语言', '英语')
  assert.ok(ui.events.indexOf('unloaded') < ui.events.indexOf('demo /Resources/example.wav'))
  assert.equal(ui.pipelines[1].config.sourceLanguage, 'en')
  assert.equal(ui.captures.length, 0)
  assert.deepEqual(ui.logs, [])
})

test('Japanese playback waits for a translated Chinese final after the audio ends', async () => {
  const ui = await launch([1, 3], {
    preferences: { sourceLanguage: 'ja' },
    delayFinal: () => true
  })
  const pipeline = ui.pipelines[0]
  assert.equal(pipeline.listenerCount('caption'), 2)
  pipeline.emit('caption', { translated: '咖喱', isFinal: false })
  pipeline.emit('caption', { translated: 'curry', isFinal: true })
  await tick()
  assert.equal(pipeline.listenerCount('caption'), 2)
  assert.equal(ui.events.includes('unloaded'), false)
  pipeline.emit('caption', { translated: '咖喱由肉类和蔬菜煮成。', isFinal: true })
  await tick()
  assert.equal(pipeline.listenerCount('caption'), 1)
  assert.ok(ui.events.includes('unloaded'))
  assert.match(ui.events.at(-1), /自己的日语视频/)
  assert.deepEqual(ui.logs, [])
})

test('switching away from a pending Japanese final releases the wait and ignores late captions', async () => {
  const ui = await launch([1, 3], {
    preferences: { sourceLanguage: 'ja' },
    delayFinal: (path) => path.endsWith('example-ja.wav')
  })
  const pipeline = ui.pipelines[0]
  assert.equal(pipeline.listenerCount('caption'), 2)
  await ui.click('视频语言', '英语')
  assert.equal(pipeline.listenerCount('caption'), 1)
  assert.ok(ui.events.includes('demo /Resources/example.wav'))
  const captions = ui.captions.length
  pipeline.emit('caption', { translated: '太晚的字幕', isFinal: true })
  await tick()
  assert.equal(ui.captions.length, captions)
  assert.deepEqual(ui.logs, [])
})

test('quitting a demo pending a translated final releases the wait', async () => {
  const ui = await launch([1], { delayFinal: () => true })
  assert.equal(ui.pipelines[0].listenerCount('caption'), 2)
  await ui.click('退出 LiveSub')
  assert.equal(ui.pipelines[0].listenerCount('caption'), 1)
  assert.deepEqual(ui.events.slice(-3), ['stop', 'unloaded', 'quit'])
  assert.deepEqual(ui.logs, [])
})

test('repeated quit requests wait for capture and engine cleanup before allowing one quit', async () => {
  const engine = deferred()
  const ui = await launch([0], { holdCapture: true, waitForEngine: () => engine.promise })
  await ui.click('退出 LiveSub')
  await ui.click('退出 LiveSub')
  assert.equal(ui.events.includes('quit'), false)
  ui.helper.close(null, 'SIGTERM')
  await tick()
  assert.equal(ui.events.includes('quit'), false)
  engine.resolve()
  await tick()
  assert.equal(ui.events.filter((event) => event === 'quit').length, 1)
  assert.deepEqual(ui.events.slice(-4), ['terminate', 'stop', 'unloaded', 'quit'])
})

test('recognition errors stop capture and unload before showing the Japanese retry prompt', async () => {
  const ui = await launch([0, 1], { preferences: { sourceLanguage: 'ja' } })
  ui.helper.stderr.write('capturing\n')
  ui.pipelines[0].emit('recognition-error', new Error('recognizer exited'))
  await tick()
  assert.deepEqual(ui.events.slice(-4), ['terminate', 'stop', 'unloaded', '本地字幕引擎未能运行'])
  assert.match(ui.dialogs.at(-1).detail, /重试日语字幕/)
  assert.equal(ui.captions.at(-1).reset, true)
  assert.equal(ui.captures.length, 1)
  await ui.click('开始字幕')
  assert.equal(ui.pipelines[1].config.sourceLanguage, 'ja')
  await ui.click('取消启动')
})

test('reads the development ASR model directory for the selected language', async () => {
  const ui = await launch([], {
    packaged: false,
    preferences: { sourceLanguage: 'ja' },
    env: {
      LIVESUB_JA_ASR_DIR: '/JapaneseASR',
      LIVESUB_ASR_DIR: '/EnglishASR',
      LIVESUB_LLAMA_URL: 'http://127.0.0.1:9999'
    }
  })
  assert.deepEqual(ui.pipelines[0].config, {
    sourceLanguage: 'ja',
    llamaUrl: 'http://127.0.0.1:9999',
    llamaApiKey: undefined,
    modelDir: '/JapaneseASR'
  })
  await ui.click('视频语言', '英语')
  assert.equal(ui.pipelines[1].config.modelDir, '/EnglishASR')
  await ui.click('取消启动')
})

test('self-test flags force English or Japanese and do not change the saved language', async () => {
  for (const [sourceLanguage, savedLanguage, flags, file] of [
    ['en', 'ja', [], 'example.wav'],
    ['ja', 'en', ['--japanese'], 'example-ja.wav']
  ]) {
    const ui = await launch([], {
      preferences: { sourceLanguage: savedLanguage },
      args: ['--livesub-self-test', ...flags]
    })
    assert.equal(ui.pipelines[0].config.sourceLanguage, sourceLanguage)
    assert.ok(ui.events.includes(`demo /Resources/${file} (silent)`))
    assert.deepEqual(ui.events.slice(-3), ['stop', 'unloaded', 'quit'])
    assert.deepEqual(ui.preferences, [])
    assert.equal(ui.captures.length, 0)
    assert.ok(ui.logs.some(([line]) => line === 'PASS packaged offline playback'))
  }
})

test('Japanese self-test fails if no translated caption renders', async () => {
  const ui = await launch([], { args: ['--livesub-self-test', '--japanese'], missingRender: true })
  assert.deepEqual(ui.events.slice(-3), ['stop', 'unloaded', 'exit 1'])
  assert.equal(
    ui.logs.some(([line]) => line === 'PASS packaged offline playback'),
    false
  )
})

test('Japanese self-test waits for a late final to reach the renderer', async () => {
  const ui = await launch([], {
    args: ['--livesub-self-test', '--japanese'],
    delayFinal: () => true,
    hiddenRenderReads: 1
  })
  assert.equal(ui.pipelines[0].listenerCount('caption'), 2)
  ui.pipelines[0].emit('caption', { translated: '咖喱由肉类和蔬菜煮成。', isFinal: true })
  await sleep(100)
  assert.deepEqual(ui.events.slice(-3), ['stop', 'unloaded', 'quit'])
  assert.ok(ui.logs.some(([line]) => line === 'PASS packaged offline playback'))
})

const translateFile = '翻译本地字幕文件…'

function fixture(t, name, text) {
  const dir = mkdtempSync(join(tmpdir(), 'livesub-menu-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const input = join(dir, name)
  writeFileSync(input, text)
  return { dir, input }
}

test('packaged Mac translates Japanese via the bundled model only and saves a new SRT', async (t) => {
  const srt = '1\n00:00:01,000 --> 00:00:02,000\nこんにちは\n\n2\n00:00:03,000 --> 00:00:04,000\nまたね'
  const { dir, input } = fixture(t, 'clip.JA.SRT', srt)
  const output = join(dir, 'clip.JA.zh-Hans.srt')
  const ui = await launch([3], {
    preferences: { sourceLanguage: 'ja' },
    input,
    targets: [join(dir, 'wrong.vtt'), input, join(dir, 'missing', 'out.srt'), output],
    translate: async (text) => {
      if (text === 'またね') throw new Error('timeout')
      return '你好'
    }
  })
  await ui.item(translateFile).click()
  assert.match(ui.openDialogs[0].title, /日语/)
  assert.deepEqual(ui.openDialogs[0].filters[0].extensions, ['srt', 'vtt'])
  assert.deepEqual(ui.requests.map((r) => r.text), ['こんにちは', 'またね'])
  const request = ui.requests[0]
  assert.equal(request.url, 'http://127.0.0.1:8888')
  assert.equal(request.config.apiKey, 'test')
  assert.equal(request.config.sourceLanguage, 'ja')
  assert.match(request.config.system, /日语字幕译成简体中文/)
  assert.equal(request.onText, undefined)
  assert.deepEqual(ui.status.filter((s) => s.includes('正在翻译字幕文件')), [
    'LiveSub · 正在翻译字幕文件 0/2',
    'LiveSub · 正在翻译字幕文件 1/2',
    'LiveSub · 正在翻译字幕文件 2/2'
  ])
  assert.equal(ui.captures.length, 0)
  assert.equal(ui.pipelines.length, 0)
  assert.deepEqual(ui.events.slice(1), ['loading', 'unloaded', 'save', 'save', 'save', 'save', '中文字幕已保存'])
  assert.equal(ui.saveDialogs[0].defaultPath, output)
  assert.match(ui.errors[0].message, /\.srt/)
  assert.match(ui.errors[1].message, /已存在/)
  assert.match(ui.errors[2].message, /ENOENT.*其他文件夹/)
  assert.match(ui.dialogs.at(-1).detail, /共 2 条，1 条保留原文/)
  assert.equal(readFileSync(input, 'utf8'), srt)
  assert.equal(readFileSync(output, 'utf8'), srt.replace('こんにちは', '你好'))
  assert.equal(ui.item(translateFile).enabled, true)
})

test('file translation is unavailable during capture and cannot overlap other jobs', async (t) => {
  const { dir, input } = fixture(t, 'clip.vtt', 'WEBVTT\n\n00:00.000 --> 00:01.000\nHello')
  const begun = deferred()
  const ui = await launch([0], {
    input,
    translate: async (_, signal) => {
      begun.resolve()
      await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
      return '迟到的译文'
    }
  })
  assert.equal(ui.item(translateFile).enabled, false)
  await ui.item(translateFile).click()
  assert.equal(ui.openDialogs.length, 0)
  await ui.click('取消启动')
  const task = ui.item(translateFile).click()
  await begun.promise
  assert.equal(ui.requests[0].config.sourceLanguage, 'en')
  assert.equal(ui.item(translateFile).enabled, false)
  assert.equal(ui.item('试播英语示例').enabled, false)
  assert.equal(ui.item('视频语言').enabled, false)
  await ui.item(translateFile).click()
  assert.equal(ui.openDialogs.length, 1)
  await ui.click('取消文件翻译')
  await task
  assert.equal(ui.requests[0].signal.aborted, true)
  assert.equal(ui.saveDialogs.length, 0)
  assert.deepEqual(ui.errors, [])
  assert.deepEqual(readdirSync(dir), ['clip.vtt'])
  assert.equal(ui.item('开始字幕').enabled, true)
})

test('canceled pickers and invalid inputs leave file mode cleanly', async (t) => {
  const { dir, input } = fixture(t, 'clip.vtt', 'Bad header')
  const canceled = await launch([3])
  await canceled.item(translateFile).click()
  assert.equal(canceled.events.includes('loading'), false)
  assert.equal(canceled.item(translateFile).enabled, true)

  const ui = await launch([3], { input, translate: async () => '你好' })
  await ui.item(translateFile).click()
  assert.equal(ui.events.includes('loading'), false)
  assert.match(ui.errors[0].message, /标头/)
  writeFileSync(input, 'WEBVTT\n\n00:00.000 --> 00:01.000\nHello')
  await ui.item(translateFile).click()
  assert.equal(ui.saveDialogs[0].defaultPath, join(dir, 'clip.zh-Hans.vtt'))
  assert.deepEqual(ui.events.slice(1), ['loading', 'unloaded', 'save'])
  assert.deepEqual(readdirSync(dir), ['clip.vtt'])
  assert.equal(ui.item('开始字幕').enabled, true)
})

test('unexpected model exit reports a failure and quitting waits for file engine shutdown', async (t) => {
  const { input } = fixture(t, 'clip.srt', '00:00:00,000 --> 00:00:01,000\nHello')
  for (const quit of [false, true]) {
    const begun = deferred()
    const shutdown = deferred()
    const ui = await launch([3], {
      input,
      waitForEngine: () => shutdown.promise,
      translate: (_, signal) => new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        begun.resolve()
      })
    })
    const task = ui.item(translateFile).click()
    await begun.promise
    if (quit) await ui.click('退出 LiveSub')
    else ui.engineExit()
    assert.equal(ui.requests[0].signal.aborted, true)
    assert.equal(ui.events.includes('quit'), false)
    shutdown.resolve()
    await task
    await tick()
    assert.equal(ui.saveDialogs.length, 0)
    if (quit) {
      assert.deepEqual(ui.events.slice(1), ['loading', 'unloaded', 'quit'])
      assert.deepEqual(ui.errors, [])
    } else {
      assert.deepEqual(ui.events.slice(1), ['loading', 'unloaded'])
      assert.match(ui.errors[0].message, /意外停止/)
      assert.equal(ui.item('开始字幕').enabled, true)
    }
  }
})
