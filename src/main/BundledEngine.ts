import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const host = '127.0.0.1'

function localPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const socket = createServer()
    socket.once('error', reject)
    socket.listen(0, host, () => {
      const address = socket.address()
      socket.close((error) => {
        if (error || !address || typeof address === 'string')
          reject(error ?? new Error('无法打开本地端口'))
        else resolve(address.port)
      })
    })
  })
}

// The packaged application owns exactly one subprocess. Pausing releases the model.
export class BundledEngine {
  private readonly lifetime = new AbortController()
  private shutdown = async () => {}

  constructor(
    private readonly resources: string,
    private readonly onExit: () => void
  ) {}

  stop() {
    this.lifetime.abort()
    return this.shutdown()
  }

  async start() {
    const { signal } = this.lifetime
    const port = await localPort()
    signal.throwIfAborted()
    const url = 'http://' + host + ':' + port
    const apiKey = randomBytes(32).toString('hex')
    const child = spawn(
      join(this.resources, 'bin', 'llama-server'),
      [
        '-m',
        join(this.resources, 'models', 'translator.gguf'),
        '--host',
        host,
        '--port',
        String(port),
        '-ngl',
        '99',
        '-c',
        '2048',
        '-np',
        '1',
        '--jinja',
        '--no-webui',
        '--reasoning',
        'off',
        '--cache-ram',
        '0',
        '--offline',
        '--log-disable'
      ],
      {
        stdio: 'ignore',
        // Avoid inheriting LLAMA_ARG_* or other developer overrides in Finder.
        env: { HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, LLAMA_API_KEY: apiKey }
      }
    )
    let ready = false
    let ended = false
    const closed = new Promise<void>((resolve) => {
      const finish = () => {
        if (ended) return
        ended = true
        resolve()
        if (ready && !signal.aborted) this.onExit()
      }
      child.once('error', finish)
      child.once('exit', finish)
    })
    this.shutdown = () => {
      if (!ended && child.pid && !child.killed) {
        child.kill('SIGTERM')
        const timer = setTimeout(() => {
          if (!ended) child.kill('SIGKILL')
        }, 2000)
        void closed.then(() => clearTimeout(timer))
      }
      return closed
    }

    const deadline = performance.now() + 90_000
    try {
      while (!ended && performance.now() < deadline) {
        signal.throwIfAborted()
        try {
          const response = await fetch(url + '/health', {
            redirect: 'error',
            signal: AbortSignal.any([signal, AbortSignal.timeout(800)])
          })
          const body = await response.json()
          if (response.ok && body.status === 'ok' && !ended && !signal.aborted) {
            ready = true
            return { url, apiKey }
          }
        } catch {
          // A refused connection is normal while the child loads the weights.
        }
        await sleep(100, undefined, { signal })
      }
      throw new Error(ended ? '本地翻译服务未能启动' : '加载本地模型超时')
    } catch (error) {
      await this.stop()
      throw error
    }
  }
}
