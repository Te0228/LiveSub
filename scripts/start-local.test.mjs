import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'

const launcher = new URL('./start-local.mjs', import.meta.url)
const serverSource = `#!/usr/bin/env node
const { appendFileSync } = require('node:fs')
const { createServer } = require('node:http')
const log = (event, data = {}) => appendFileSync(process.env.MOCK_LOG, JSON.stringify({ event, pid: process.pid, ...data }) + '\\n')
const args = process.argv.slice(2)
log('server-start', { args })
if (process.env.MOCK_SERVER_EXIT) process.exit(+process.env.MOCK_SERVER_EXIT)
process.on('SIGTERM', () => {
  if (process.env.MOCK_IGNORE_TERM) { log('server-ignored-sigterm'); return }
  log('server-stop')
  process.exit(0)
})
let checks = 0
createServer((request, response) => {
  if (request.url !== '/health') { response.writeHead(404).end(); return }
  const status = ++checks === 1 ? 503 : 200
  const state = checks === 2 || process.env.MOCK_NEVER_READY ? 'loading' : 'ok'
  log('health', { status, state })
  response.writeHead(status).end(JSON.stringify({ status: state }))
}).listen(+args[args.indexOf('--port') + 1], args[args.indexOf('--host') + 1])
`

const workerSource = `
const { appendFileSync } = require('node:fs')
const log = (event) => appendFileSync(process.env.MOCK_LOG, JSON.stringify({ event, pid: process.pid }) + '\\n')
process.on('SIGTERM', () => { log('worker-stop'); process.exit(0) })
log('worker-start')
setInterval(() => {}, 1000)
`

const appSource = `
const { appendFileSync } = require('node:fs')
const { spawn } = require('node:child_process')
const log = (event, data = {}) => appendFileSync(process.env.MOCK_LOG, JSON.stringify({ event, pid: process.pid, ...data }) + '\\n')
const url = process.env.LIVESUB_LLAMA_URL
log('app-start', { args: process.argv.slice(2), cwd: process.cwd(), url, runAsNode: 'ELECTRON_RUN_AS_NODE' in process.env })
if (process.env.MOCK_APP_STAY) {
  process.on('SIGTERM', () => { log('app-stop'); process.exit(0) })
  if (process.env.MOCK_WORKER) spawn(process.execPath, ['-e', ${JSON.stringify(workerSource)}], { stdio: 'ignore' })
  setInterval(() => {}, 1000)
} else {
  process.exit(+process.env.MOCK_APP_EXIT || 0)
}
`

function stop(pid) {
  try {
    process.kill(pid, 'SIGKILL')
  } catch (error) {
    if (error.code !== 'ESRCH') throw error
  }
}

async function fixture(t) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'LiveSub launcher test '))
  const cwd = join(root, 'caller workspace')
  const models = join(root, 'resources/models/qwen')
  const scripts = join(root, 'scripts')
  const electronBin = join(root, 'node_modules/electron-vite/bin')
  const server = join(root, 'mock binaries', 'llama-server')
  const model = join(models, 'Qwen3.5-0.8B-Q8_0.gguf')
  const log = join(root, 'events.jsonl')
  await Promise.all([cwd, models, scripts, electronBin, dirname(server)].map((dir) => mkdir(dir, { recursive: true })))
  const program = join(scripts, 'start-local.mjs')
  await Promise.all([
    copyFile(launcher, program),
    writeFile(server, serverSource, { mode: 0o755 }),
    writeFile(join(electronBin, 'electron-vite.js'), appSource),
    writeFile(model, 'mock model, no weights'),
    writeFile(log, '')
  ])

  const events = async () => (await readFile(log, 'utf8')).trim().split('\n').filter(Boolean).map((line) => JSON.parse(line))
  const env = {
    ...process.env,
    PATH: `${dirname(server)}:${dirname(process.execPath)}:${process.env.PATH}`,
    ELECTRON_RUN_AS_NODE: '1',
    MOCK_LOG: log
  }
  delete env.QWEN_0_8B
  delete env.QWEN_2B
  delete env.LLAMA_SERVER

  let child
  t.after(async () => {
    if (child && child.exitCode === null && child.signalCode === null) {
      const finished = once(child, 'exit')
      child.kill('SIGTERM')
      await Promise.race([finished, delay(2_500, undefined, { ref: false })])
      if (child.exitCode === null && child.signalCode === null) stop(child.pid)
    }
    const records = await events()
    for (const event of records.filter(({ event }) => event.endsWith('-start'))) {
      if (!records.some((record) => record.pid === event.pid && record.event.endsWith('-stop'))) stop(event.pid)
    }
    await rm(root, { recursive: true, force: true })
  })

  function run(args = [], overrides = {}) {
    child = spawn(process.execPath, [program, ...args], {
      cwd, env: { ...env, ...overrides }, stdio: ['ignore', 'pipe', 'pipe']
    })
    let output = ''
    child.stdout.on('data', (line) => { output += line })
    child.stderr.on('data', (line) => { output += line })
    const finished = once(child, 'close').then(([code, signal]) => ({ code, signal, output }))
    return { child, finished }
  }

  async function until(event) {
    const deadline = performance.now() + 4_000
    while (performance.now() < deadline) {
      const found = (await events()).find((record) => record.event === event)
      if (found) return found
      await delay(20)
    }
    assert.fail(`No ${event} event. Captured events: ${JSON.stringify(await events())}`)
  }

  return { root, cwd, model, server, run, events, until }
}

const options = { skip: process.platform === 'win32', timeout: 8_000 }

test('waits for llama-server readiness and runs the local electron-vite with the default model', options, async (t) => {
  const f = await fixture(t)
  const { code, output } = await f.run().finished
  assert.equal(code, 0, output)
  const [{ args }, ...events] = await f.events()
  const port = Number(args[args.indexOf('--port') + 1])
  assert.ok(port > 0 && port <= 65535)
  assert.deepEqual(args, [
    '-m', f.model, '--host', '127.0.0.1', '--port', String(port), '-ngl', '99',
    '-c', '2048', '-np', '1', '--jinja', '--no-webui', '--reasoning', 'off',
    '--chat-template-kwargs', '{"enable_thinking":false}', '--cache-ram', '0'
  ])
  assert.deepEqual(events.map(({ event }) => event), ['health', 'health', 'health', 'app-start', 'server-stop'])
  assert.deepEqual(events.slice(0, 3).map(({ status, state }) => [status, state]), [[503, 'ok'], [200, 'loading'], [200, 'ok']])
  const { pid, ...app } = events[3]
  assert.deepEqual(app, { event: 'app-start', args: ['dev'], cwd: f.root, url: `http://127.0.0.1:${port}`, runAsNode: false })
})

test('accepts model and server path overrides and preserves the app exit code', options, async (t) => {
  const f = await fixture(t)
  const customModel = join(f.root, 'alternate $(exit 42).gguf')
  await writeFile(customModel, 'mock model, no weights')
  const { code, output } = await f.run(['2B'], {
    QWEN_2B: relative(f.cwd, customModel), LLAMA_SERVER: relative(f.cwd, f.server), MOCK_APP_EXIT: '23'
  }).finished
  assert.equal(code, 23, output)
  const events = await f.events()
  assert.equal(events[0].args[1], customModel)
  assert.equal(events.at(-1).event, 'server-stop')
})

test('reports the expected model filename and override when a model is missing', options, async (t) => {
  const f = await fixture(t)
  const { code, output } = await f.run(['2B']).finished
  assert.equal(code, 1, output)
  assert.match(output, /Cannot read model 2B .*Qwen3\.5-2B\.Q3_K_M\.gguf.*QWEN_2B/)
  assert.deepEqual(await f.events(), [])
})

test('rejects unknown profiles before spawning anything', options, async (t) => {
  const f = await fixture(t)
  const { code, output } = await f.run(['4B']).finished
  assert.equal(code, 1, output)
  assert.match(output, /Usage: node scripts\/start-local\.mjs \[0\.8B\|2B\]/)
  assert.deepEqual(await f.events(), [])
})

test('reports a missing llama-server executable before launching the app', options, async (t) => {
  const f = await fixture(t)
  const { code, output } = await f.run([], { LLAMA_SERVER: './missing-server' }).finished
  assert.equal(code, 1, output)
  assert.match(output, /could not start llama-server:.*ENOENT/)
  assert.match(output, /Set LLAMA_SERVER or add llama-server to PATH/)
  assert.deepEqual(await f.events(), [])
})

test('reports llama-server exiting before readiness and skips launching the app', options, async (t) => {
  const f = await fixture(t)
  const { code, output } = await f.run([], { MOCK_SERVER_EXIT: '42' }).finished
  assert.equal(code, 1, output)
  assert.match(output, /llama-server exited \(code 42\) before \/health was ready/)
  assert.deepEqual((await f.events()).map(({ event }) => event), ['server-start'])
})

test('SIGTERM during startup stops llama-server without opening the app', options, async (t) => {
  const f = await fixture(t)
  const { child, finished } = f.run([], { MOCK_NEVER_READY: '1' })
  await f.until('health')
  assert.ok(child.kill('SIGTERM'))
  const { code, signal, output } = await finished
  assert.equal(code, 143, output)
  assert.equal(signal, null)
  const events = await f.events()
  assert.ok(events.some(({ event }) => event === 'server-stop'))
  assert.ok(!events.some(({ event }) => event === 'app-start'))
})

test('SIGINT stops the server, electron-vite and its app process', options, async (t) => {
  const f = await fixture(t)
  const { child, finished } = f.run([], { MOCK_APP_STAY: '1', MOCK_WORKER: '1' })
  await f.until('worker-start')
  assert.ok(child.kill('SIGINT'))
  const { code, signal, output } = await finished
  assert.equal(code, 130, output)
  assert.equal(signal, null)
  const events = (await f.events()).map(({ event }) => event)
  for (const event of ['server-stop', 'app-stop', 'worker-stop']) assert.ok(events.includes(event), events.join(', '))
})

test('cleans up the app when the server exits after readiness', options, async (t) => {
  const f = await fixture(t)
  const { finished } = f.run([], { MOCK_APP_STAY: '1', MOCK_WORKER: '1' })
  await f.until('worker-start')
  const { pid } = await f.until('server-start')
  process.kill(pid, 'SIGTERM')
  const { code, output } = await finished
  assert.equal(code, 1, output)
  assert.match(output, /llama-server exited \(code 0\)/)
  const events = (await f.events()).map(({ event }) => event)
  for (const event of ['app-stop', 'worker-stop']) assert.ok(events.includes(event), events.join(', '))
})

test('forces the owned llama-server to exit if it ignores SIGTERM', options, async (t) => {
  const f = await fixture(t)
  const { code, output } = await f.run([], { MOCK_IGNORE_TERM: '1' }).finished
  assert.equal(code, 0, output)
  const events = await f.events()
  assert.equal(events.at(-1).event, 'server-ignored-sigterm')
  assert.throws(() => process.kill(events[0].pid, 0), { code: 'ESRCH' })
})
