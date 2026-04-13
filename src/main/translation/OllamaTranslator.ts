import { Ollama } from 'ollama'

/** Language-specific system prompts for better translation quality */
const LANG_PROMPTS: Record<string, string> = {
  en: '你是一个英译中翻译引擎。只输出中文译文，不要解释。',
  ja: '你是一个日译中翻译引擎。只输出中文译文，不要解释。',
  ko: '你是一个韩译中翻译引擎。只输出中文译文，不要解释。',
  fr: '你是一个法译中翻译引擎。只输出中文译文，不要解释。',
  de: '你是一个德译中翻译引擎。只输出中文译文，不要解释。',
  es: '你是一个西班牙语译中翻译引擎。只输出中文译文，不要解释。',
  pt: '你是一个葡萄牙语译中翻译引擎。只输出中文译文，不要解释。',
  ru: '你是一个俄译中翻译引擎。只输出中文译文，不要解释。',
  th: '你是一个泰译中翻译引擎。只输出中文译文，不要解释。',
  ar: '你是一个阿拉伯语译中翻译引擎。只输出中文译文，不要解释。',
}

const DEFAULT_PROMPT = '翻译为中文，只输出译文，不要解释。'

export class OllamaTranslator {
  private client: Ollama
  private model: string
  private currentAbort: AbortController | null = null

  constructor(host = 'http://127.0.0.1:11434', model = 'qwen2.5:7b') {
    this.client = new Ollama({ host })
    this.model = model
  }

  setModel(model: string): void {
    this.model = model
  }

  setHost(host: string): void {
    this.client = new Ollama({ host })
  }

  async checkStatus(): Promise<boolean> {
    try {
      await this.client.list()
      return true
    } catch {
      return false
    }
  }

  async listModels(): Promise<string[]> {
    try {
      const response = await this.client.list()
      return response.models.map((m) => m.name)
    } catch {
      return []
    }
  }

  /**
   * Translate text to Chinese with streaming partial results.
   * @param text Source text to translate
   * @param sourceLang ISO 639-1 language code for source-specific prompts
   * @param onChunk Called with accumulated partial translation as tokens arrive
   * @returns Complete translation
   */
  async translate(
    text: string,
    sourceLang = 'en',
    onChunk?: (partial: string) => void
  ): Promise<string> {
    if (!text.trim()) return ''

    // Abort any previous in-flight translation (stale)
    this.abort()
    this.currentAbort = new AbortController()

    const systemPrompt = LANG_PROMPTS[sourceLang] ?? DEFAULT_PROMPT

    try {
      const response = await this.client.chat({
        model: this.model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: text }
        ],
        stream: true,
        options: {
          temperature: 0.1,
          num_predict: 200,
          num_ctx: 512,
          // Low repeat_penalty for natural translation
          repeat_penalty: 1.0,
        }
      })

      let result = ''
      for await (const part of response) {
        if (this.currentAbort?.signal.aborted) break
        result += part.message.content
        onChunk?.(result)
      }

      return result.trim()
    } catch (error) {
      if (this.currentAbort?.signal.aborted) return ''
      console.error('[ollama] Translation error:', error)
      throw error
    } finally {
      this.currentAbort = null
    }
  }

  /** Abort in-flight translation (e.g., when a newer chunk supersedes) */
  abort(): void {
    if (this.currentAbort) {
      this.currentAbort.abort()
      this.currentAbort = null
    }
  }
}
