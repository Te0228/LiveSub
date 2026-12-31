const { readFileSync } = require('node:fs')
const { resolve, dirname } = require('node:path')
const { createRequire } = require('node:module')
const root = resolve(__dirname, '../../../..')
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
module.exports={load:(n)=>load(resolve(__dirname,'baseline-main',n+'.ts')),root}
