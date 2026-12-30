const { readFileSync } = require('node:fs')
const { resolve, dirname } = require('node:path')
const { createRequire } = require('node:module')
const root = resolve(__dirname, '../../..')
const dep = createRequire(resolve(root, 'package.json')),
  ts = dep('typescript')
function load(file) {
  const src = readFileSync(file, 'utf8')
  const js = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText
  const exports = {}
  const req = (n) =>
    n === 'electron'
      ? { app: { getAppPath: () => root } }
      : n.startsWith('.')
        ? load(resolve(dirname(file), n + '.ts'))
        : dep(n)
  new Function('require', 'exports', js)(req, exports)
  return exports
}
function pair(n) {
  const raw = readFileSync(resolve(__dirname, '../11-optimize/data/pair-' + n + '.wav'))
  const pos = raw.indexOf('data') + 8
  const inputLong = Float32Array.from(
    { length: (raw.length - pos) / 2 },
    (_, i) => raw.readInt16LE(pos + i * 2) / 32768
  )
  const reference = JSON.parse(readFileSync(resolve(__dirname, '../11-optimize/data/clock.json')))[n - 1]
  const audio = new Float32Array(320 * Math.ceil((2560 + reference.sentence2EndSample + 32000) / 320))
  audio.set(inputLong.subarray(0, reference.sentence2EndSample), 2560)
  return { audio, second: reference.sentence2StartSample / 16, end: reference.sentence2EndSample / 16 }
}
module.exports = {
  load: (n) =>
    load(resolve(process.env.BASE === '1' ? __dirname + '/baseline' : root, 'src/main', n + '.ts')),
  pair,
  root
}
