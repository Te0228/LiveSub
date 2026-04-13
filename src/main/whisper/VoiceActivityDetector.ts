import { EventEmitter } from 'events'
import { InferenceSession, Tensor } from 'onnxruntime-node'
import { join } from 'path'
import { app } from 'electron'
import { existsSync } from 'fs'

interface VADOptions {
  threshold: number
  silenceDurationMs: number
  /** Max chunk duration before forced flush (ms) */
  maxChunkMs: number
  /** Min chunk duration to emit (ms) */
  minChunkMs: number
  sampleRate: number
}

const DEFAULT_OPTIONS: VADOptions = {
  threshold: 0.5,
  silenceDurationMs: 400,
  maxChunkMs: 2000,
  minChunkMs: 600,
  sampleRate: 16000
}

const FRAME_SIZE = 512 // Silero VAD frame size (32ms @ 16kHz)

/**
 * Neural Voice Activity Detector using Silero VAD (ONNX).
 *
 * Events:
 * - 'chunk' (pcm: Float32Array) — speech audio chunk (after silence or max duration)
 * - 'silence' — speech ended
 */
export class VoiceActivityDetector extends EventEmitter {
  private options: VADOptions
  private session: InferenceSession | null = null
  private state: Tensor
  private isSpeaking = false
  private buffer: Float32Array[] = []
  private bufferSamples = 0
  private silenceSamples = 0
  // Frame accumulator
  private frameBuffer = new Float32Array(FRAME_SIZE * 2)
  private frameOffset = 0
  // Serialize async inference calls
  private inferQueue: Promise<void> = Promise.resolve()

  constructor(options?: Partial<VADOptions>) {
    super()
    this.options = { ...DEFAULT_OPTIONS, ...options }
    this.state = new Tensor('float32', new Float32Array(2 * 1 * 128), [2, 1, 128])
  }

  async init(): Promise<void> {
    const modelPath = this.getModelPath()
    if (!existsSync(modelPath)) {
      console.warn(`[vad] Silero VAD not found at ${modelPath}, using RMS fallback`)
      return
    }
    try {
      this.session = await InferenceSession.create(modelPath, {
        executionProviders: ['cpu']
      })
      console.log('[vad] Silero VAD loaded')
    } catch (err) {
      console.error('[vad] Failed to load Silero VAD:', err)
    }
  }

  private getModelPath(): string {
    if (app?.isPackaged) {
      return join(process.resourcesPath, 'vad', 'silero_vad.onnx')
    }
    return join(app?.getAppPath() ?? process.cwd(), 'resources', 'vad', 'silero_vad.onnx')
  }

  process(pcm: Float32Array): void {
    if (this.session) {
      this.processNeural(pcm)
    } else {
      this.processRMS(pcm)
    }
  }

  private processNeural(pcm: Float32Array): void {
    // Append to frame accumulator
    if (this.frameOffset + pcm.length > this.frameBuffer.length) {
      const newBuf = new Float32Array(this.frameOffset + pcm.length + FRAME_SIZE)
      newBuf.set(this.frameBuffer.subarray(0, this.frameOffset))
      this.frameBuffer = newBuf
    }
    this.frameBuffer.set(pcm, this.frameOffset)
    this.frameOffset += pcm.length

    // Process all complete frames — queued sequentially to maintain order
    while (this.frameOffset >= FRAME_SIZE) {
      const frame = this.frameBuffer.slice(0, FRAME_SIZE)
      this.frameBuffer.copyWithin(0, FRAME_SIZE, this.frameOffset)
      this.frameOffset -= FRAME_SIZE
      this.inferQueue = this.inferQueue.then(() => this.inferFrame(frame))
    }
  }

  private async inferFrame(frame: Float32Array): Promise<void> {
    if (!this.session) return

    try {
      const inputTensor = new Tensor('float32', frame, [1, FRAME_SIZE])
      const srTensor = new Tensor('int64', BigInt64Array.from([BigInt(this.options.sampleRate)]), [])
      const result = await this.session.run({
        input: inputTensor,
        state: this.state,
        sr: srTensor
      })

      this.state = result.stateN as Tensor
      const probability = (result.output as Tensor).data[0] as number
      this.handleVADResult(probability, frame)
    } catch {
      // Skip frame on error
    }
  }

  private handleVADResult(probability: number, frame: Float32Array): void {
    const isSpeech = probability > this.options.threshold

    if (isSpeech) {
      this.silenceSamples = 0
      if (!this.isSpeaking) {
        this.isSpeaking = true
        this.buffer = []
        this.bufferSamples = 0
      }
      this.buffer.push(frame)
      this.bufferSamples += frame.length

      const bufferMs = (this.bufferSamples / this.options.sampleRate) * 1000
      if (bufferMs >= this.options.maxChunkMs) {
        this.flushBuffer()
      }
    } else if (this.isSpeaking) {
      this.silenceSamples += frame.length
      this.buffer.push(frame)
      this.bufferSamples += frame.length

      const silenceMs = (this.silenceSamples / this.options.sampleRate) * 1000
      if (silenceMs >= this.options.silenceDurationMs) {
        this.flushBuffer()
        this.emit('silence')
        this.isSpeaking = false
        this.silenceSamples = 0
      }
    }
  }

  private processRMS(pcm: Float32Array): void {
    let sum = 0
    for (let i = 0; i < pcm.length; i++) sum += pcm[i] * pcm[i]
    const rms = Math.sqrt(sum / pcm.length)
    const isSpeech = rms > 0.01

    if (isSpeech) {
      this.silenceSamples = 0
      if (!this.isSpeaking) {
        this.isSpeaking = true
        this.buffer = []
        this.bufferSamples = 0
      }
      this.buffer.push(new Float32Array(pcm))
      this.bufferSamples += pcm.length

      const bufferMs = (this.bufferSamples / this.options.sampleRate) * 1000
      if (bufferMs >= this.options.maxChunkMs) {
        this.flushBuffer()
      }
    } else if (this.isSpeaking) {
      this.silenceSamples += pcm.length
      this.buffer.push(new Float32Array(pcm))
      this.bufferSamples += pcm.length

      const silenceMs = (this.silenceSamples / this.options.sampleRate) * 1000
      if (silenceMs >= this.options.silenceDurationMs) {
        this.flushBuffer()
        this.emit('silence')
        this.isSpeaking = false
        this.silenceSamples = 0
      }
    }
  }

  reset(): void {
    this.isSpeaking = false
    this.buffer = []
    this.bufferSamples = 0
    this.silenceSamples = 0
    this.frameOffset = 0
    this.state = new Tensor('float32', new Float32Array(2 * 1 * 128), [2, 1, 128])
  }

  private flushBuffer(): void {
    if (this.buffer.length === 0) return

    const totalLength = this.buffer.reduce((sum, buf) => sum + buf.length, 0)
    const durationMs = (totalLength / this.options.sampleRate) * 1000

    if (durationMs >= this.options.minChunkMs) {
      const merged = new Float32Array(totalLength)
      let offset = 0
      for (const buf of this.buffer) {
        merged.set(buf, offset)
        offset += buf.length
      }
      this.emit('chunk', merged)
    }

    this.buffer = []
    this.bufferSamples = 0
  }
}
