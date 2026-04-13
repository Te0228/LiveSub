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
  original: string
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
 * Caption pipeline: Audio -> VAD -> Whisper -> Display original -> Translate -> Display translation.
 *
 * Design:
 * 1. VAD emits speech chunks (max 2s, or on silence).
 * 2. Whisper transcribes — original text is shown immediately.
 * 3. Translation runs async — streaming tokens update the display progressively.
 * 4. On silence, the current line is finalized.
 */
export class CaptionPipeline extends EventEmitter {
  private vad: VoiceActivityDetector
  private whisper: WhisperSubprocess
  private nllb: NLLBTranslator
  private ollama: OllamaTranslator | null = null

  private processingCount = 0
  private pendingSilence = false

  constructor(private config: PipelineConfig) {
    super()
    this.vad = new VoiceActivityDetector({
      threshold: config.vadThreshold ?? 0.5,
      silenceDurationMs: config.vadSilenceDurationMs ?? 400,
    })
    this.whisper = new WhisperSubprocess()
    this.nllb = new NLLBTranslator()

    if (config.useOllama && config.ollamaHost) {
      this.ollama = new OllamaTranslator(config.ollamaHost, config.ollamaModel ?? 'qwen2.5:7b')
    }

    this.vad.on('chunk', (pcm: Float32Array) => {
      const duration = (pcm.length / 16000).toFixed(1)
      console.log(`[pipeline] chunk: ${duration}s`)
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
    this.ollama?.abort()
  }

  private async processChunk(pcm: Float32Array) {
    this.processingCount++
    const duration = (pcm.length / 16000).toFixed(1)

    try {
      // 1. Transcribe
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

      // 2. If source is already Chinese, emit directly — no translation needed
      if (language === 'zh') {
        this.emitCaption(text, text, true)
        return
      }

      // 3. Show original text immediately while translation runs
      this.emitCaption(text, '', false)

      // 4. Translate — Ollama streaming first, NLLB fallback
      let translated = ''

      if (this.ollama) {
        this.ollama.abort() // Cancel any stale in-flight translation
        try {
          translated = await this.ollama.translate(text, language, (partial) => {
            this.emitCaption(text, partial, false)
          })
        } catch {
          // Ollama unavailable, fall through to NLLB
        }
      }

      if (!translated) {
        translated = await this.nllb.translate(text, language)
      }

      if (!translated) return

      // 5. Emit final with complete translation
      this.emitCaption(text, translated, true)
      console.log(`[pipeline] translated: "${translated}"`)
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
  }

  private emitCaption(original: string, translated: string, isFinal: boolean) {
    this.emit('caption', { original, translated, isFinal } as CaptionEvent)
  }
}
