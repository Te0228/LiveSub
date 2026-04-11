import { EventEmitter } from 'events'
import { VoiceActivityDetector } from '../whisper/VoiceActivityDetector'
import { WhisperSubprocess, WhisperResult } from '../whisper/WhisperSubprocess'
import { NLLBTranslator } from '../translation/NLLBTranslator'
import { OllamaTranslator } from '../translation/OllamaTranslator'

const NON_SPEECH_RE = /^\s*[\[\(（【\*].*[\]\)）】\*]\s*$/
const NON_SPEECH_KEYWORDS = [
  'music', 'applause', 'laughter', 'silence', 'noise', 'cough',
  'sigh', 'knock', 'click', 'beep', 'ring', 'buzzing', 'static',
  'inaudible', 'unintelligible', 'indistinct',
  '音楽', '拍手', '笑', '沈黙', 'ため息', '咳',
]

function isNonSpeech(text: string): boolean {
  if (NON_SPEECH_RE.test(text)) return true
  const lower = text.toLowerCase()
  if (lower.length < 30 && NON_SPEECH_KEYWORDS.some(kw => lower.includes(kw))) return true
  if (/^(.{1,8})\1{3,}$/.test(text.replace(/\s/g, ''))) return true
  return false
}

export interface CaptionEvent {
  translated: string
  isFinal: boolean
}

export interface PipelineConfig {
  whisperModel: string
  ollamaHost?: string
  ollamaModel?: string
  useOllama?: boolean
  vadThreshold?: number
  vadSilenceDurationMs?: number
}

/**
 * Central pipeline: Audio → VAD → Whisper → Translate → Caption events.
 *
 * - Whisper runs as a subprocess (crash-safe, proper language detection)
 * - NLLB translates directly from source language to Chinese (no English intermediate)
 * - Ollama optionally provides streaming translation for better UX
 */
export class CaptionPipeline extends EventEmitter {
  private vad: VoiceActivityDetector
  private whisper: WhisperSubprocess
  private nllb: NLLBTranslator
  private ollama: OllamaTranslator | null = null

  private committedTranslation = ''
  private processingCount = 0
  private pendingSilence = false

  constructor(private config: PipelineConfig) {
    super()
    this.vad = new VoiceActivityDetector({
      threshold: config.vadThreshold ?? 0.5,
      silenceDurationMs: config.vadSilenceDurationMs ?? 500,
    })
    this.whisper = new WhisperSubprocess()
    this.nllb = new NLLBTranslator()

    if (config.useOllama && config.ollamaHost) {
      this.ollama = new OllamaTranslator(config.ollamaHost, config.ollamaModel ?? 'qwen2.5:7b')
    }

    this.vad.on('chunk', (pcm: Float32Array) => {
      console.log(`[pipeline] chunk: ${(pcm.length / 16000).toFixed(1)}s`)
      this.processChunk(pcm)
    })
    this.vad.on('silence', () => this.handleSilence())
  }

  async init(): Promise<void> {
    console.log('[pipeline] Initializing models...')
    const t0 = Date.now()
    await Promise.all([
      this.whisper.init(this.config.whisperModel),
      this.nllb.init(),
      this.vad.init(),
    ])
    console.log(`[pipeline] All models ready in ${Date.now() - t0}ms`)
  }

  feedAudio(pcm: Float32Array): void {
    this.vad.process(pcm)
  }

  stop(): void {
    this.whisper.stop()
  }

  private async processChunk(pcm: Float32Array) {
    this.processingCount++
    const duration = (pcm.length / 16000).toFixed(1)

    try {
      // 1. Transcribe (subprocess — crash-safe)
      let result: WhisperResult
      try {
        result = await this.whisper.transcribe(pcm)
      } catch (err) {
        console.error(`[pipeline] Whisper error (skipping): ${err}`)
        return
      }

      const { text, language } = result
      if (!text || isNonSpeech(text)) return
      console.log(`[pipeline] [${language}] (${duration}s): "${text}"`)

      // 2. Translate
      const baseTranslation = this.committedTranslation
      let translated = ''

      // Try Ollama streaming first
      if (this.ollama) {
        try {
          translated = await this.ollama.translate(text, 'Chinese', (partial) => {
            this.emitCaption(baseTranslation + partial, false)
          })
        } catch {
          // Ollama unavailable, fall through to NLLB
        }
      }

      // Fallback: NLLB direct translation (source lang → Chinese)
      if (!translated) {
        translated = await this.nllb.translate(text, language)
      }

      if (!translated) return

      this.committedTranslation = baseTranslation + translated
      this.emitCaption(this.committedTranslation, false)
      console.log(`[pipeline] display: "${this.committedTranslation}"`)
    } catch (err) {
      console.error('[pipeline] error:', err)
    } finally {
      this.processingCount--
      if (this.pendingSilence && this.processingCount === 0) {
        this.finalizeLine()
      }
    }
  }

  private handleSilence() {
    if (this.processingCount > 0) {
      this.pendingSilence = true
    } else {
      this.finalizeLine()
    }
  }

  private finalizeLine() {
    this.pendingSilence = false
    if (this.committedTranslation) {
      console.log(`[pipeline] finalize: "${this.committedTranslation}"`)
      this.emitCaption(this.committedTranslation, true)
    }
    this.committedTranslation = ''
  }

  private emitCaption(translated: string, isFinal: boolean) {
    this.emit('caption', { translated, isFinal } as CaptionEvent)
  }
}
