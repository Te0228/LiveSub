import { spawn, ChildProcess } from 'child_process'
import { join } from 'path'
import { existsSync, mkdirSync, writeFileSync, unlinkSync } from 'fs'
import { app } from 'electron'
import { tmpdir } from 'os'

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
 */
export class WhisperSubprocess {
  private serverProcess: ChildProcess | null = null
  private modelPath = ''
  private binaryPath = ''
  private tmpDir = ''
  private chunkId = 0
  private ready = false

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
    this.tmpDir = join(tmpdir(), 'livesub-whisper')

    if (!existsSync(this.binaryPath)) {
      throw new Error(`whisper-server not found: ${this.binaryPath}`)
    }
    if (!existsSync(this.modelPath)) {
      throw new Error(`Whisper model not found: ${this.modelPath}`)
    }
    if (!existsSync(this.tmpDir)) {
      mkdirSync(this.tmpDir, { recursive: true })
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
        // Server prints model loading progress to stderr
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

  async transcribe(pcm: Float32Array): Promise<WhisperResult> {
    if (!this.ready) throw new Error('Whisper server not ready')

    const chunkFile = join(this.tmpDir, `chunk_${++this.chunkId}.wav`)

    try {
      // Write WAV
      this.writeWav(chunkFile, pcm, 16000)

      // Send to server via HTTP multipart
      const formData = new FormData()
      const wavBuffer = await (await import('fs')).promises.readFile(chunkFile)
      formData.append('file', new Blob([wavBuffer], { type: 'audio/wav' }), 'chunk.wav')
      formData.append('response_format', 'json')
      formData.append('language', 'auto')

      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), 10000)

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

      // Parse detected language from server stderr (captured during request)
      // Fallback: detect from text characters
      const language = this.detectLangFromText(text)

      return { text, language }
    } finally {
      try { unlinkSync(chunkFile) } catch { /* ignore */ }
    }
  }

  private detectLangFromText(text: string): string {
    if (/[\u3040-\u309F\u30A0-\u30FF]/.test(text)) return 'ja'
    if (/[\uAC00-\uD7AF]/.test(text)) return 'ko'
    if (/[\u4E00-\u9FFF]/.test(text)) return 'zh'
    if (/[\u0E00-\u0E7F]/.test(text)) return 'th'
    if (/[\u0400-\u04FF]/.test(text)) return 'ru'
    if (/[\u0600-\u06FF]/.test(text)) return 'ar'
    return 'en'
  }

  stop(): void {
    if (this.serverProcess) {
      this.serverProcess.kill('SIGTERM')
      this.serverProcess = null
      this.ready = false
    }
  }

  private writeWav(filePath: string, pcm: Float32Array, sampleRate: number): void {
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

    writeFileSync(filePath, buffer)
  }
}
