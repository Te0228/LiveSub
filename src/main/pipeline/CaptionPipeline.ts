import { EventEmitter } from 'events'
import { AudioCaptureManager } from '../audio/AudioCaptureManager'
import { VoiceActivityDetector } from '../whisper/VoiceActivityDetector'
import { WhisperManager } from '../whisper/WhisperManager'
import { OllamaTranslator } from '../translation/OllamaTranslator'
import { CaptionData, PipelineStatus, TranscriptEntry, AppSettings, DEFAULT_SETTINGS } from '../types'

export class CaptionPipeline extends EventEmitter {
  private audioCapture: AudioCaptureManager
  private vad: VoiceActivityDetector
  private whisper: WhisperManager
  private translator: OllamaTranslator
  private isRunning = false
  private settings: AppSettings = { ...DEFAULT_SETTINGS }

  constructor() {
    super()
    this.audioCapture = new AudioCaptureManager()
    this.vad = new VoiceActivityDetector()
    this.whisper = new WhisperManager()
    this.translator = new OllamaTranslator()

    this.setupVAD()
  }

  getAudioCapture(): AudioCaptureManager {
    return this.audioCapture
  }

  getWhisper(): WhisperManager {
    return this.whisper
  }

  getTranslator(): OllamaTranslator {
    return this.translator
  }

  updateSettings(settings: Partial<AppSettings>): void {
    Object.assign(this.settings, settings)

    if (settings.ollamaModel) {
      this.translator.setModel(settings.ollamaModel)
    }
    if (settings.ollamaHost) {
      this.translator.setHost(settings.ollamaHost)
    }
    if (settings.vadThreshold !== undefined || settings.vadSilenceDurationMs !== undefined) {
      this.vad.updateOptions({
        threshold: this.settings.vadThreshold,
        silenceDurationMs: this.settings.vadSilenceDurationMs
      })
    }
  }

  async start(): Promise<void> {
    if (this.isRunning) return

    // Load whisper model
    if (!this.whisper.isModelLoaded()) {
      this.emitStatus('idle')
      await this.whisper.loadModel(this.settings.whisperModel)
    }

    // Start audio capture — auto-select first device if none configured
    let deviceId = this.settings.audioDeviceId
    if (deviceId < 0) {
      const devices = await this.audioCapture.listDevices()
      deviceId = devices.length > 0 ? devices[0].id : 0
    }

    this.audioCapture.on('audioData', (pcm: Float32Array) => {
      this.vad.process(pcm)
    })

    await this.audioCapture.startCapture(deviceId)
    this.isRunning = true
    this.emitStatus('listening')
  }

  async stop(): Promise<void> {
    if (!this.isRunning) return

    this.translator.abort()
    await this.audioCapture.stopCapture()
    this.audioCapture.removeAllListeners('audioData')
    this.vad.reset()
    this.isRunning = false
    this.emitStatus('idle')
  }

  getStatus(): PipelineStatus['state'] {
    if (!this.isRunning) return 'idle'
    return 'listening'
  }

  // Callbacks
  onCaption(callback: (data: CaptionData) => void): void {
    this.on('caption', callback)
  }

  onStatus(callback: (status: PipelineStatus) => void): void {
    this.on('status', callback)
  }

  onTranscript(callback: (entry: TranscriptEntry) => void): void {
    this.on('transcript', callback)
  }

  private setupVAD(): void {
    this.vad.on('speech', async (pcm: Float32Array) => {
      await this.processSegment(pcm)
    })
  }

  private async processSegment(pcm: Float32Array): Promise<void> {
    try {
      // Step 1: Transcribe
      this.emitStatus('transcribing')
      const result = await this.whisper.transcribe(pcm, {
        language: this.settings.sourceLanguage
      })

      if (!result.text.trim()) {
        this.emitStatus('listening')
        return
      }

      // Send original text immediately
      this.emitCaption({ original: result.text, translated: '', isFinal: false })

      // Step 2: Translate
      this.emitStatus('translating')
      const translated = await this.translator.translate(
        result.text,
        this.settings.targetLanguage === 'zh' ? 'Chinese' : this.settings.targetLanguage,
        (partial) => {
          this.emitCaption({ original: result.text, translated: partial, isFinal: false })
        }
      )

      // Final caption
      this.emitCaption({ original: result.text, translated, isFinal: true })

      // Append to transcript history
      this.emit('transcript', {
        timestamp: Date.now(),
        original: result.text,
        translated
      } satisfies TranscriptEntry)

      this.emitStatus('listening')
    } catch (error) {
      console.error('Pipeline segment processing error:', error)
      this.emitStatus('error', (error as Error).message)
      // Recover back to listening
      setTimeout(() => {
        if (this.isRunning) this.emitStatus('listening')
      }, 2000)
    }
  }

  private emitCaption(data: CaptionData): void {
    this.emit('caption', data)
  }

  private emitStatus(state: PipelineStatus['state'], error?: string): void {
    this.emit('status', { state, error })
  }
}
