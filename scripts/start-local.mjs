import { spawn } from 'node:child_process'
import { constants, existsSync } from 'node:fs'
import { access, stat } from 'node:fs/promises'
import { get } from 'node:http'
import { createServer } from 'node:net'
import { constants as os } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const host = '127.0.0.1'
const profiles = new Map([
  ['0.8B', { variable: 'QWEN_0_8B', filename: 'Qwen3.5-0.8B-Q8_0.gguf' }],
  ['2B', { variable: 'QWEN_2B', filename: 'Qwen3.5-2B.Q3_K_M.gguf' }]
])

function localPort() {
  const socket = createServer()
  return new Promise((resolvePort, reject) => {
    socket.once('error', reject)
    socket.listen(0, host, () => {
      const { port } = socket.address()
      socket.close((error) => error ? reject(error) : resolvePort(port))
    })
  })
}

function health(url, signal) {
  return new Promise((resolveHealth, reject) => {
    get(`${url}/health`, { agent: false, signal }, (response) => {
      if (response.statusCode !== 200) {
        response.destroy()
        resolveHealth(false)
        return
      }
      response.setEncoding('utf8')
      let body = ''
      response.on('data', (chunk) => { body += chunk })
      response.on('error', reject)
      response.on('end', () => {
        try {
          resolveHealth(JSON.parse(body)?.status === 'ok')
        } catch {
          resolveHealth(false)
        }
      })
    }).on('error', reject)
  })
}

async function waitForHealth(url, signal) {
  const timeout = AbortSignal.timeout(120_000)
  const startup = AbortSignal.any([signal, timeout])
  try {
    while (!startup.aborted) {
      const probe = AbortSignal.any([startup, AbortSignal.timeout(1_000)])
      if (await health(url, probe).catch(() => false)) return 'ready'
      await delay(100, undefined, { signal: startup })
    }
  } catch (error) {
    if (!startup.aborted) throw error
  }
  if (timeout.aborted) throw new Error(`llama-server did not become healthy within 120 seconds (${url})`)
  return 'stopped'
}

const windows = process.platform === 'win32'

function startChild(name, command, args, env = process.env) {
  const child = spawn(command, args, { cwd: root, env, stdio: 'inherit', detached: !windows, shell: false })
  const done = new Promise((finish) => {
    child.once('error', (error) => finish({ name, error }))
    child.once('exit', (code, signal) => finish({ name, code, signal }))
  })
  return { child, done }
}

function signalGroup(group, signal) {
  try {
    process.kill(group, signal)
    return true
  } catch (error) {
    if (error.code !== 'ESRCH') throw error
    return false
  }
}

async function stopChildren(children) {
  if (windows) {
    await Promise.all(children.map(async ({ child }) => {
      if (!child.pid || child.exitCode !== null || child.signalCode !== null) return
      const killer = startChild('taskkill', 'taskkill.exe', ['/PID', String(child.pid), '/T', '/F'])
      const { code } = await killer.done
      if (code !== 0) child.kill()
    }))
  } else {
    // electron-vite also spawns Electron. Each child has its own process group.
    let groups = children.flatMap(({ child }) => child.pid ? [-child.pid] : [])
    groups = groups.filter((group) => signalGroup(group, 'SIGTERM'))
    const deadline = performance.now() + 2_000
    while (groups.length && performance.now() < deadline) {
      await delay(50)
      groups = groups.filter((group) => signalGroup(group, 0))
    }
    for (const group of groups) signalGroup(group, 'SIGKILL')
  }
  await Promise.all(children.map(({ done }) => done))
}

function describeExit({ name, code, signal, error }) {
  if (error) return `could not start ${name}: ${error.message}`
  return `${name} exited (${signal ?? `code ${code}`})`
}

async function run() {
  const [name = '0.8B', ...extra] = process.argv.slice(2)
  const profile = profiles.get(name)
  if (!profile || extra.length) throw new Error('Usage: node scripts/start-local.mjs [0.8B|2B]')

  const model = resolve(process.env[profile.variable] || join(root, 'resources/models/qwen', profile.filename))
  try {
    if (!(await stat(model)).isFile()) throw new Error('expected a file')
    await access(model, constants.R_OK)
  } catch (error) {
    throw new Error(`Cannot read model ${name} at ${model} (${error.code ?? error.message}). Set ${profile.variable} to a readable GGUF file.`)
  }

  const electronVite = join(root, 'node_modules/electron-vite/bin/electron-vite.js')
  try {
    await access(electronVite, constants.R_OK)
  } catch {
    throw new Error(`Cannot find electron-vite at ${electronVite}. Install the repository dependencies first.`)
  }

  const localServer = join(root, 'resources/bin/llama-server')
  const serverOverride = process.env.LLAMA_SERVER || (existsSync(localServer) ? localServer : undefined)
  const command = serverOverride && /[\\/]/.test(serverOverride) ? resolve(serverOverride) : serverOverride || 'llama-server'
  const children = []
  const lifetime = new AbortController()
  let exitSignal
  const stopped = new Promise((finish) => lifetime.signal.addEventListener('abort', () => finish('stopped'), { once: true }))
  const interrupt = (signal) => {
    exitSignal ??= signal
    lifetime.abort()
  }
  const interruptCode = () => 128 + os.signals[exitSignal]
  process.on('SIGINT', interrupt)
  process.on('SIGTERM', interrupt)
  try {
    const port = await localPort()
    if (exitSignal) return interruptCode()
    const url = `http://${host}:${port}`
    console.log(`Starting llama-server for ${name} at ${url}`)
    const server = startChild('llama-server', command, [
      '-m', model, '--host', host, '--port', String(port), '-ngl', '99',
      '-c', '2048', '-np', '1', '--jinja', '--no-webui', '--reasoning', 'off',
      '--chat-template-kwargs', '{"enable_thinking":false}', '--cache-ram', '0'
    ])
    children.push(server)
    const ready = await Promise.race([waitForHealth(url, lifetime.signal), server.done, stopped])
    if (exitSignal) return interruptCode()
    if (ready !== 'ready') {
      const hint = ready.error?.code === 'ENOENT' ? '. Set LLAMA_SERVER or add llama-server to PATH.' : ''
      throw new Error(`${describeExit(ready)} before /health was ready${hint}`)
    }

    const env = { ...process.env, LIVESUB_LLAMA_URL: url }
    delete env.ELECTRON_RUN_AS_NODE
    const app = startChild('electron-vite', process.execPath, [electronVite, 'dev'], env)
    children.push(app)
    const result = await Promise.race([app.done, server.done, stopped])
    if (exitSignal) return interruptCode()
    if (result.name === 'llama-server' || result.error) throw new Error(describeExit(result))
    return result.signal ? 128 + os.signals[result.signal] : result.code
  } finally {
    lifetime.abort()
    try {
      await stopChildren(children)
    } finally {
      process.off('SIGINT', interrupt)
      process.off('SIGTERM', interrupt)
    }
  }
}

try {
  process.exitCode = await run()
} catch (error) {
  console.error(`[start-local] ${error.message}`)
  process.exitCode = 1
}
