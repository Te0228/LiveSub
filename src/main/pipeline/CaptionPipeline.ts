import { EventEmitter } from 'events'
import { SherpaStreamingRecognizer } from '../asr/SherpaStreamingRecognizer'
import { NLLBTranslator } from '../translation/NLLBTranslator'
import { OllamaTranslator } from '../translation/OllamaTranslator'

export interface CaptionEvent {
  original: string
  translated: string
  isFinal: boolean
}

export interface PipelineConfig {
  whisperModel: string  // kept for compatibility, not used by sherpa
  ollamaHost?: string
  ollamaModel?: string
  useOllama?: boolean
  vadThreshold?: number
  vadSilenceDurationMs?: number
}

/**
 * Real-time caption pipeline using streaming ASR.
 *
 * Flow:
 * 1. Audio frames → sherpa-onnx streaming recognizer (token-level output)
 * 2. Partial text → display original immediately
 * 3. Endpoint (sentence done) → translate → display translation
 * 4. Translation runs async with streaming display
 *
 * No more VAD → chunk → whisper HTTP. Audio goes directly to recognizer.
 */
export class CaptionPipeline extends EventEmitter {
  private recognizer: SherpaStreamingRecognizer
  private nllb: NLLBTranslator
  private ollama: OllamaTranslator | null = null

  constructor(private config: PipelineConfig) {
    super()
    this.recognizer = new SherpaStreamingRecognizer()
    this.nllb = new NLLBTranslator()

    if (config.useOllama && config.ollamaHost) {
      this.ollama = new OllamaTranslator(config.ollamaHost, config.ollamaModel ?? 'qwen2.5:7b')
    }

    // Partial result — show original text as it streams in token by token
    this.recognizer.on('partial', (text: string) => {
      this.emitCaption(text, '', false)
    })

    // Final result — sentence complete, translate it
    this.recognizer.on('final', (text: string) => {
      console.log(`[pipeline] final: "${text}"`)
      this.translateAndEmit(text)
    })
  }

  async init(): Promise<void> {
    console.log('[pipeline] Initializing models...')
    const t0 = Date.now()
    await Promise.all([
      this.recognizer.init(),
      this.nllb.init(),
    ])
    console.log(`[pipeline] All models ready in ${Date.now() - t0}ms`)
  }

  feedAudio(pcm: Float32Array): void {
    this.recognizer.feedAudio(pcm)
  }

  stop(): void {
    this.recognizer.stop()
    this.ollama?.abort()
  }

  private async translateAndEmit(text: string) {
    // Detect if already Chinese — skip translation
    if (this.isChinese(text)) {
      this.emitCaption(text, text, true)
      return
    }

    // Show original as final while translation runs
    this.emitCaption(text, '', false)

    const lang = this.detectLang(text)
    let translated = ''

    // Ollama streaming translation
    if (this.ollama) {
      this.ollama.abort()
      try {
        translated = await this.ollama.translate(text, lang, (partial) => {
          this.emitCaption(text, partial, false)
        })
      } catch {
        // Fall through to NLLB
      }
    }

    // NLLB fallback
    if (!translated) {
      translated = await this.nllb.translate(text, lang)
    }

    if (translated) {
      this.emitCaption(text, translated, true)
      console.log(`[pipeline] translated: "${translated}"`)
    } else {
      // No translation available, finalize with original
      this.emitCaption(text, text, true)
    }
  }

  private isChinese(text: string): boolean {
    let cjk = 0
    for (const ch of text) {
      const code = ch.codePointAt(0) ?? 0
      if (code >= 0x4E00 && code <= 0x9FFF) cjk++
    }
    return cjk > text.length * 0.3
  }

  private detectLang(text: string): string {
    for (const ch of text) {
      const code = ch.codePointAt(0) ?? 0
      if (code >= 0x3040 && code <= 0x309F) return 'ja'
      if (code >= 0x30A0 && code <= 0x30FF) return 'ja'
      if (code >= 0xAC00 && code <= 0xD7AF) return 'ko'
      if (code >= 0x4E00 && code <= 0x9FFF) return 'zh'
    }
    if (/[àâéèêëïôùûüÿçæœ]/i.test(text)) return 'fr'
    if (/[äöüß]/i.test(text)) return 'de'
    if (/[ñ¿¡]/i.test(text)) return 'es'
    if (/[\u0400-\u04FF]/.test(text)) return 'ru'
    return 'en'
  }

  private emitCaption(original: string, translated: string, isFinal: boolean) {
    this.emit('caption', { original, translated, isFinal } as CaptionEvent)
  }
}
