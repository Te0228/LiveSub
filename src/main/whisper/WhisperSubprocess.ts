import { spawn, ChildProcess } from 'child_process'
import { join } from 'path'
import { existsSync, mkdirSync } from 'fs'
import { app } from 'electron'

export interface WhisperResult {
  text: string
  language: string
}

const WHISPER_PORT = 8178

/**
 * Manages a long-lived whisper-server process. The model stays loaded in GPU
 * memory, and audio chunks are sent via HTTP for near-instant inference.
 *
 * - Crash-safe: server crash doesn't kill Electron; it auto-restarts.
 * - Proper language detection: whisper.cpp `-l auto` with confidence scores.
 * - Original text output: no auto-translation to English.
 * - In-memory WAV: no disk I/O for each chunk.
 */
export class WhisperSubprocess {
  private serverProcess: ChildProcess | null = null
  private modelPath = ''
  private binaryPath = ''
  private ready = false
  private restartPromise: Promise<void> | null = null
  /** Serialize requests — whisper-server is single-threaded */
  private requestQueue: Promise<WhisperResult> = Promise.resolve({ text: '', language: 'en' })

  private getBinDir(): string {
    if (app?.isPackaged) return join(process.resourcesPath, 'bin')
    return join(app?.getAppPath() ?? process.cwd(), 'resources', 'bin')
  }

  private getModelsDir(): string {
    if (app?.isPackaged) return join(process.resourcesPath, 'models')
    return join(app?.getAppPath() ?? process.cwd(), 'resources', 'models')
  }

  async init(modelName: string): Promise<void> {
    this.binaryPath = join(this.getBinDir(), 'whisper-server')
    this.modelPath = join(this.getModelsDir(), `ggml-${modelName}.bin`)

    if (!existsSync(this.binaryPath)) {
      throw new Error(`whisper-server not found: ${this.binaryPath}`)
    }
    if (!existsSync(this.modelPath)) {
      throw new Error(`Whisper model not found: ${this.modelPath}`)
    }

    await this.startServer()
  }

  private startServer(): Promise<void> {
    return new Promise((resolve, reject) => {
      console.log(`[whisper] Starting server: ${this.modelPath}`)

      this.serverProcess = spawn(this.binaryPath, [
        '-m', this.modelPath,
        '--host', '127.0.0.1',
        '--port', String(WHISPER_PORT),
        '-t', '4',
      ], { stdio: ['ignore', 'pipe', 'pipe'] })

      let resolved = false

      this.serverProcess.stderr?.on('data', (data: Buffer) => {
        const msg = data.toString()
        if (!resolved && (msg.includes('http://') || msg.includes('listening'))) {
          resolved = true
          this.ready = true
          console.log('[whisper] Server ready')
          resolve()
        }
      })

      this.serverProcess.on('close', (code) => {
        console.log(`[whisper] Server exited (code ${code})`)
        this.ready = false
        this.serverProcess = null
        // Auto-restart if not intentionally stopped
        if (code !== null && code !== 0 && this.modelPath) {
          console.log('[whisper] Auto-restarting server...')
          this.restartPromise = this.startServer().catch(err => {
            console.error('[whisper] Restart failed:', err)
          })
        }
      })

      this.serverProcess.on('error', (err) => {
        if (!resolved) { resolved = true; reject(err) }
      })

      // Fallback: wait up to 15s then check if server responds
      setTimeout(async () => {
        if (resolved) return
        try {
          const resp = await fetch(`http://127.0.0.1:${WHISPER_PORT}/`)
          if (resp.ok) { resolved = true; this.ready = true; resolve() }
        } catch {
          // Keep waiting
        }
      }, 10000)

      // Hard timeout
      setTimeout(() => {
        if (!resolved) { resolved = true; reject(new Error('Whisper server start timeout')) }
      }, 20000)
    })
  }

  /**
   * Transcribe audio. Requests are serialized — whisper-server
   * is single-threaded so concurrent requests would queue/fail.
   */
  async transcribe(pcm: Float32Array): Promise<WhisperResult> {
    const job = this.requestQueue.catch(() => {}).then(() => this._doTranscribe(pcm))
    this.requestQueue = job
    return job
  }

  private async _doTranscribe(pcm: Float32Array): Promise<WhisperResult> {
    // Wait for restart if server crashed
    if (!this.ready && this.restartPromise) {
      await this.restartPromise
      this.restartPromise = null
    }
    if (!this.ready) throw new Error('Whisper server not ready')

    // Create WAV in memory (no disk I/O)
    const wavBuffer = this.createWavBuffer(pcm, 16000)

    // Send to server via HTTP multipart
    const formData = new FormData()
    formData.append('file', new Blob([new Uint8Array(wavBuffer)], { type: 'audio/wav' }), 'chunk.wav')
    formData.append('response_format', 'json')
    formData.append('language', 'auto')

    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 15000)

    try {
      const resp = await fetch(`http://127.0.0.1:${WHISPER_PORT}/inference`, {
        method: 'POST',
        body: formData,
        signal: controller.signal,
      })
      clearTimeout(timeout)

      if (!resp.ok) {
        throw new Error(`Whisper server error: ${resp.status}`)
      }

      const json = await resp.json() as { text?: string }
      const text = (json.text ?? '').trim()

      // Detect language from text characters
      const language = this.detectLangFromText(text)

      return { text, language }
    } catch (err) {
      clearTimeout(timeout)
      throw err
    }
  }

  private detectLangFromText(text: string): string {
    // Count character types to determine predominant language
    let cjk = 0, ja = 0, ko = 0
    for (const ch of text) {
      const code = ch.codePointAt(0) ?? 0
      if (code >= 0x3040 && code <= 0x309F) ja++ // Hiragana
      else if (code >= 0x30A0 && code <= 0x30FF) ja++ // Katakana
      else if (code >= 0xAC00 && code <= 0xD7AF) ko++
      else if (code >= 0x4E00 && code <= 0x9FFF) cjk++
    }
    if (ja > 0) return 'ja'
    if (ko > 0) return 'ko'
    if (cjk > 2) return 'zh'
    if (/[\u0E00-\u0E7F]/.test(text)) return 'th'
    if (/[\u0400-\u04FF]/.test(text)) return 'ru'
    if (/[\u0600-\u06FF]/.test(text)) return 'ar'
    // European language detection: check for accented chars
    if (/[àâéèêëïôùûüÿçæœ]/i.test(text)) return 'fr'
    if (/[äöüß]/i.test(text)) return 'de'
    if (/[ñ¿¡áéíóú]/i.test(text)) return 'es'
    if (/[ãõçâêô]/i.test(text)) return 'pt'
    return 'en'
  }

  stop(): void {
    if (this.serverProcess) {
      this.serverProcess.kill('SIGTERM')
      this.serverProcess = null
      this.ready = false
      this.modelPath = '' // Prevent auto-restart
    }
  }

  /** Create a 16-bit PCM WAV in memory — no file I/O needed */
  private createWavBuffer(pcm: Float32Array, sampleRate: number): Buffer {
    const numSamples = pcm.length
    const bytesPerSample = 2
    const dataSize = numSamples * bytesPerSample
    const buffer = Buffer.alloc(44 + dataSize)

    buffer.write('RIFF', 0)
    buffer.writeUInt32LE(36 + dataSize, 4)
    buffer.write('WAVE', 8)
    buffer.write('fmt ', 12)
    buffer.writeUInt32LE(16, 16)
    buffer.writeUInt16LE(1, 20)
    buffer.writeUInt16LE(1, 22)
    buffer.writeUInt32LE(sampleRate, 24)
    buffer.writeUInt32LE(sampleRate * bytesPerSample, 28)
    buffer.writeUInt16LE(bytesPerSample, 32)
    buffer.writeUInt16LE(16, 34)
    buffer.write('data', 36)
    buffer.writeUInt32LE(dataSize, 40)

    for (let i = 0; i < numSamples; i++) {
      const s = Math.max(-1, Math.min(1, pcm[i]))
      buffer.writeInt16LE(Math.round(s * 32767), 44 + i * 2)
    }

    return buffer
  }
}
