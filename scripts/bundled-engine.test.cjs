const assert = require('node:assert/strict')
const { test } = require('node:test')
const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { once } = require('node:events')
const { EventEmitter } = require('node:events')
const { load } = require('../prototype/evidence/11-optimize/load.cjs')
const { BundledEngine } = load('BundledEngine')
const { LlamaTranslator } = load('translation/LlamaTranslator')

function fixture(t, mode) {
  const dir = mkdtempSync(join(tmpdir(), 'LiveSub app '))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  mkdirSync(join(dir, 'bin'))
  if (mode === 'missing') return dir
  writeFileSync(
    join(dir, 'bin/llama-server'),
    `#!${process.execPath}
const args = process.argv.slice(2)
const option = name => args[args.indexOf(name)+1]
const key = process.env.LLAMA_API_KEY
if (!key || args.includes(key) || !args.includes('--offline') || !args.includes('--no-webui') ||
    option('--host') !== '127.0.0.1' || !option('-m').endsWith('/models/translator.gguf')) process.exit(2)
const http = require('node:http')
let checks = 0
http.createServer((req,res) => {
  if (req.url === '/health') {
    if (++checks < 2) return res.writeHead(503).end('{}')
    return res.end(JSON.stringify({status:'ok'}))
  }
  if (req.url === '/exit') return process.exit(1)
  if (req.headers.authorization !== 'Bearer '+key) return res.writeHead(401).end()
  res.writeHead(200,{'Content-Type':'text/event-stream'})
  const send = c=>res.write('data: '+JSON.stringify({choices:[c]})+'\\n\\n')
  send({delta:{content:'植物'},finish_reason:null})
  send({delta:{},finish_reason:'stop'})
  res.end('data: [DONE]\\n\\n')
}).listen(+option('--port'),option('--host'))
`,
    { mode: 0o755 }
  )
  return dir
}

const options = { skip: process.platform === 'win32', timeout: 10000 }

test(
  'packaged translation waits for health, authenticates and releases the port on pause',
  options,
  async (t) => {
    const dir = fixture(t)
    let failures = 0
    const keys = new Set()
    for (let i = 0; i < 2; i++) {
      const engine = new BundledEngine(dir, () => failures++)
      t.after(() => engine.stop())
      const { url, apiKey } = await engine.start()
      assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/)
      assert.equal((await fetch(url + '/v1/chat/completions')).status, 401)
      assert.equal(await new LlamaTranslator(url, { apiKey }).translate('Plants'), '植物')
      keys.add(apiKey)
      await Promise.all([engine.stop(), engine.stop()])
      await assert.rejects(fetch(url + '/health'))
    }
    assert.equal(failures, 0)
    assert.equal(keys.size, 2)
  }
)

test(
  'missing executable fails promptly and cancellation during startup is safe',
  options,
  async (t) => {
    const missing = new BundledEngine(fixture(t, 'missing'), () =>
      assert.fail('unexpected exit alert')
    )
    await assert.rejects(missing.start(), /未能启动/)
    await missing.stop()
    const engine = new BundledEngine(fixture(t), () => assert.fail('cancelled on purpose'))
    const starting = engine.start()
    await engine.stop()
    await assert.rejects(starting, { name: 'AbortError' })
  }
)

test('an unexpected engine exit is reported once', options, async (t) => {
  const events = new EventEmitter()
  let failures = 0
  const engine = new BundledEngine(fixture(t), () => {
    failures++
    events.emit('failed')
  })
  t.after(() => engine.stop())
  const { url } = await engine.start()
  const failure = once(events, 'failed')
  await assert.rejects(fetch(url + '/exit'))
  await failure
  await engine.stop()
  assert.equal(failures, 1)
})
