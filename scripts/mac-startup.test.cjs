// Model Finder startup and the capture helper protocol without a microphone,
// TCC changes, or running Electron. Real packaged playback is checked separately.
const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { EventEmitter } = require('node:events')
const { PassThrough } = require('node:stream')
const { setImmediate: tick } = require('node:timers/promises')
const ts = require('typescript')

const code = ts.transpileModule(readFileSync(join(__dirname, '../src/main/index.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText

async function launch(...responses) {
  const events = []
  const app = Object.assign(new EventEmitter(), {
    isPackaged: true,
    requestSingleInstanceLock: () => true,
    whenReady: () => Promise.resolve(),
    getPath: () => '/fake',
    quit: () => events.push('quit'),
    exit: () => events.push('exit')
  })
  let menu, helper
  class Tray {
    setTitle() {}
    setToolTip() {}
    setContextMenu(items) {
      menu = items
    }
  }
  class Window extends EventEmitter {
    constructor() {
      super()
      this.webContents = Object.assign(new EventEmitter(), {
        send: (_, e) => {
          if (e.translated) events.push(e.translated)
        }
      })
    }
    setAlwaysOnTop() {}
    setVisibleOnAllWorkspaces() {}
    isDestroyed() {
      return false
    }
    loadFile() {
      queueMicrotask(() => this.webContents.emit('did-finish-load'))
    }
  }
  class Engine {
    async start() {
      events.push('loading')
      return { url: 'http://127.0.0.1:8888', apiKey: 'test' }
    }
    async stop() {
      events.push('unloaded')
    }
  }
  class Pipeline extends EventEmitter {
    async init() {
      events.push('ready')
    }
    stop() {
      events.push('stop')
    }
  }
  const modules = {
    electron: {
      app,
      Tray,
      BrowserWindow: Window,
      nativeImage: { createEmpty: () => null },
      Menu: { buildFromTemplate: (items) => items },
      shell: { openExternal: async (url) => events.push(url) },
      dialog: {
        showMessageBox: async (options) => {
          events.push(options.message)
          return { response: responses.shift() ?? options.cancelId }
        }
      }
    },
    './BundledEngine': { BundledEngine: Engine },
    './pipeline/CaptionPipeline': { CaptionPipeline: Pipeline },
    './translation/LlamaTranslator': { LlamaTranslator: class {} },
    './OverlayControls': { attachOverlay: () => () => [], home: () => ({}) },
    './asr/PcmFrames': { PcmFrames: class {} },
    './Example': {
      playExample: async (_, pipeline) => {
        events.push('demo')
        pipeline.emit('caption', { translated: '光合作用', isFinal: true })
      }
    },
    child_process: {
      spawn: (binary) => {
        assert.equal(binary, '/Resources/bin/mac-audio-capture')
        events.push('capture')
        helper = Object.assign(new EventEmitter(), {
          stderr: new PassThrough(),
          stdout: new PassThrough(),
          kill: () => {
            events.push('terminate')
            helper.stderr.end()
          }
        })
        return helper
      }
    }
  }
  const processStub = Object.assign(new EventEmitter(), {
    argv: [],
    env: {},
    platform: 'darwin',
    resourcesPath: '/Resources'
  })
  new Function('require', 'exports', 'process', '__dirname', code)(
    (name) => modules[name] ?? require(name),
    {},
    processStub,
    '/app/out/main'
  )
  await tick()
  return {
    events,
    get helper() {
      return helper
    },
    click: async (label) => {
      const item = menu.find((i) => i.label === label)
      assert.ok(item && item.enabled !== false, label)
      item.click()
      await tick()
    }
  }
}

test('choosing Later leaves capture and models off, demo returns to the guide without recording', async () => {
  const ui = await launch(2, 2)
  assert.equal(ui.events.length, 1)
  await ui.click('试播英语示例')
  assert.ok(ui.events.includes('demo') && ui.events.includes('unloaded'))
  assert.equal(ui.helper, undefined)
  assert.match(ui.events.at(-1), /自己的视频/)
})
test('only a ready helper enables live status and pausing releases both subprocesses', async () => {
  const ui = await launch(0)
  assert.deepEqual(ui.events.slice(-3), ['loading', 'ready', 'capture'])
  assert.ok(!ui.events.some((s) => s.includes('字幕已开启')))
  ui.helper.stderr.write('capturing\n')
  assert.match(ui.events.at(-1), /字幕已开启/)
  await ui.click('暂停字幕')
  ui.helper.emit('close', 1)
  await tick()
  assert.deepEqual(ui.events.slice(-3), ['terminate', 'stop', 'unloaded'])
})
test('permission failure offers settings and retry starts a fresh capture', async () => {
  const ui = await launch(0, 0, 1)
  ui.helper.emit('close', 1)
  await tick()
  assert.match(ui.events.at(-1), /Privacy_ScreenCapture/)
  await ui.click('开始字幕')
  const old = ui.helper
  old.emit('close', 1)
  await tick()
  assert.notEqual(old, ui.helper)
  assert.equal(ui.events.filter((e) => e === 'capture').length, 3)
  await ui.click('取消启动')
})
