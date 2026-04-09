import { EventEmitter } from 'events'

interface VADOptions {
  threshold: number
  silenceDurationMs: number
  minSpeechDurationMs: number
  maxSpeechDurationMs: number
  sampleRate: number
}

const DEFAULT_OPTIONS: VADOptions = {
  threshold: 0.01,
  silenceDurationMs: 800,
  minSpeechDurationMs: 500,
  maxSpeechDurationMs: 15000,
  sampleRate: 16000
}

export class VoiceActivityDetector extends EventEmitter {
  private options: VADOptions
  private isSpeaking = false
  private speechBuffer: Float32Array[] = []
  private silenceSamples = 0
  private speechSamples = 0

  constructor(options?: Partial<VADOptions>) {
    super()
    this.options = { ...DEFAULT_OPTIONS, ...options }
  }

  updateOptions(options: Partial<VADOptions>): void {
    Object.assign(this.options, options)
  }

  process(pcm: Float32Array): void {
    const rms = this.calculateRMS(pcm)
    const isSpeech = rms > this.options.threshold

    if (isSpeech) {
      this.silenceSamples = 0
      this.speechSamples += pcm.length

      if (!this.isSpeaking) {
        this.isSpeaking = true
        this.speechBuffer = []
      }
      this.speechBuffer.push(new Float32Array(pcm))

      // Force segment if max duration reached
      const speechDurationMs = (this.speechSamples / this.options.sampleRate) * 1000
      if (speechDurationMs >= this.options.maxSpeechDurationMs) {
        this.emitSpeechSegment()
      }
    } else {
      if (this.isSpeaking) {
        this.silenceSamples += pcm.length
        this.speechBuffer.push(new Float32Array(pcm))

        const silenceDurationMs = (this.silenceSamples / this.options.sampleRate) * 1000
        if (silenceDurationMs >= this.options.silenceDurationMs) {
          this.emitSpeechSegment()
        }
      }
    }
  }

  reset(): void {
    this.isSpeaking = false
    this.speechBuffer = []
    this.silenceSamples = 0
    this.speechSamples = 0
  }

  private emitSpeechSegment(): void {
    const speechDurationMs = (this.speechSamples / this.options.sampleRate) * 1000

    if (speechDurationMs >= this.options.minSpeechDurationMs && this.speechBuffer.length > 0) {
      // Merge all buffered chunks
      const totalLength = this.speechBuffer.reduce((sum, buf) => sum + buf.length, 0)
      const merged = new Float32Array(totalLength)
      let offset = 0
      for (const buf of this.speechBuffer) {
        merged.set(buf, offset)
        offset += buf.length
      }
      this.emit('speech', merged)
    }

    this.isSpeaking = false
    this.speechBuffer = []
    this.silenceSamples = 0
    this.speechSamples = 0
  }

  private calculateRMS(pcm: Float32Array): number {
    let sum = 0
    for (let i = 0; i < pcm.length; i++) {
      sum += pcm[i] * pcm[i]
    }
    return Math.sqrt(sum / pcm.length)
  }
}
