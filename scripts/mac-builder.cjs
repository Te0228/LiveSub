// Dedicated offline Mac build. Never publish from a local packaging command.
const { execFileSync } = require('node:child_process')
const { join, resolve } = require('node:path')
const { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs')
const { build, Arch, Platform } = require('electron-builder')
const root = join(__dirname, '..')
const profile = process.argv[2] ?? '0.8B'
const models = new Map([
  ['0.8B', 'Qwen3.5-0.8B-Q8_0.gguf'],
  ['2B', 'Qwen3.5-2B.Q3_K_M.gguf']
])
if (
  process.platform !== 'darwin' ||
  process.arch !== 'arm64' ||
  !models.has(profile) ||
  process.argv.length > 3
)
  throw new Error('On an Apple Silicon Mac, run npm run package:mac -- 0.8B or 2B')

const run = (program, args, options = {}) =>
  execFileSync(program, args, { cwd: root, stdio: 'inherit', ...options })
const output = 'dist/mac-en-ja-' + profile
const name = 'LiveSub-' + profile + '-arm64.dmg'
const cli = 'Contents/MacOS/LiveSub'
const file = (from, to) => ({ from: join(root, from), to })

// A fresh builder project prevents legacy config and unrelated ML dependencies
// from entering the disk image. Never copy the dev checkout or the model folder.
function stage(dir) {
  const { name, description, version, main } = require('../package.json')
  const dependencies = {}
  for (const pkg of ['sherpa-onnx-node', 'sherpa-onnx-darwin-arm64']) {
    const source = join(root, 'node_modules', pkg)
    dependencies[pkg] = require(join(source, 'package.json')).version
    cpSync(source, join(dir, 'node_modules', pkg), {
      recursive: true,
      filter: (path) => !path.endsWith('/libonnxruntime.dylib')
    })
  }
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ name, description, version, main, dependencies })
  )
  cpSync(join(root, 'out'), join(dir, 'out'), { recursive: true })
}

async function main() {
  run('python3', ['-B', 'scripts/prepare-mac.py', profile])
  run('npm', ['run', 'build'])
  mkdirSync(join(root, output), { recursive: true })
  writeFileSync(join(root, output, 'profile.txt'), 'Qwen3.5 ' + profile + '\n')
  const projectDir = mkdtempSync(join(root, 'dist/staging-'))
  try {
    stage(projectDir)
    await build({
      projectDir,
      targets: Platform.MAC.createTarget(['dmg'], Arch.arm64),
      publish: 'never',
      config: {
        extends: null,
        appId: 'com.livesub.app',
        productName: 'LiveSub',
        directories: { buildResources: join(root, 'build'), output: join(root, output) },
        electronDist: join(root, 'node_modules/electron/dist'),
        electronVersion: require('electron/package.json').version,
        npmRebuild: false,
        files: [
          'out/main/**/*',
          'out/preload/overlay.js',
          'out/renderer/overlay/**/*',
          'out/renderer/assets/overlay-*',
          'out/renderer/assets/client-*',
          'package.json'
        ],
        asarUnpack: ['node_modules/sherpa-onnx-darwin-arm64/**'],
        extraResources: [
          file('resources/models/qwen/' + models.get(profile), 'models/translator.gguf'),
          {
            ...file('resources/models/sherpa-streaming-en', 'models/sherpa-streaming-en'),
            filter: [
              'encoder-epoch-99-avg-1.onnx',
              'decoder-epoch-99-avg-1.onnx',
              'joiner-epoch-99-avg-1.onnx',
              'tokens.txt'
            ]
          },
          {
            ...file('resources/models/sensevoice-ja', 'models/sensevoice-ja'),
            filter: ['model.int8.onnx', 'tokens.txt']
          },
          file('resources/bin/mac-audio-capture', 'bin/mac-audio-capture'),
          {
            from: resolve(root, process.env.LIVESUB_MAC_SERVER || 'resources/bin/llama-server'),
            to: 'bin/llama-server'
          },
          file('build/example.wav', 'example.wav'),
          file('build/example-ja.wav', 'example-ja.wav'),
          file('build/licenses', 'licenses'),
          file(output + '/profile.txt', 'licenses/profile.txt'),
          file('dist/licenses/onnxruntime-notices.txt', 'licenses/onnxruntime-notices.txt'),
          file('node_modules/react/LICENSE', 'licenses/react.txt'),
          file('node_modules/electron/dist/LICENSE', 'licenses/electron.txt'),
          file('node_modules/electron/dist/LICENSES.chromium.html', 'licenses/chromium.html')
        ],
        mac: {
          identity: null,
          minimumSystemVersion: '15.0',
          category: 'public.app-category.utilities',
          extendInfo: {
            LSUIElement: true,
            NSAudioCaptureUsageDescription: 'LiveSub 使用系统声音生成本地中文字幕。',
            NSScreenCaptureUsageDescription: 'LiveSub 只处理系统播放的声音，不保存画面或音频。'
          }
        },
        dmg: { artifactName: name, title: 'LiveSub', writeUpdateInfo: false },
        afterPack: async ({ appOutDir }) => {
          const app = join(appOutDir, 'LiveSub.app')
          run('codesign', ['--force', '--deep', '--sign', '-', '--timestamp=none', app])
          run('codesign', ['--verify', '--deep', '--strict', app])
          const env = { ...process.env }
          delete env.ELECTRON_RUN_AS_NODE
          run(join(app, cli), ['--livesub-self-test'], { env, timeout: 120000 })
          run(join(app, cli), ['--livesub-self-test', '--japanese'], { env, timeout: 120000 })
        }
      }
    })
  } finally {
    rmSync(projectDir, { recursive: true, force: true })
  }
  const dmg = join(root, output, name)
  run('hdiutil', ['verify', dmg])
  const hash = run('shasum', ['-a', '256', name], { cwd: join(root, output), stdio: 'pipe' })
  writeFileSync(dmg + '.sha256', hash)
  console.log('Verified', dmg)
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
