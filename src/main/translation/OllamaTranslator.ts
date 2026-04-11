import { Ollama } from 'ollama'

export class OllamaTranslator {
  private client: Ollama
  private model: string
  private abortController: AbortController | null = null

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

  async translate(
    text: string,
    targetLang = 'Chinese',
    onChunk?: (partial: string) => void
  ): Promise<string> {
    if (!text.trim()) return ''

    this.abortController = new AbortController()

    try {
      const response = await this.client.chat({
        model: this.model,
        messages: [
          {
            role: 'system',
            content: `翻译为${targetLang}，只输出译文`
          },
          {
            role: 'user',
            content: text
          }
        ],
        stream: true,
        options: {
          temperature: 0.1,
          num_predict: 128,
          num_ctx: 512
        }
      })

      let result = ''
      for await (const part of response) {
        if (this.abortController?.signal.aborted) break
        result += part.message.content
        onChunk?.(result)
      }

      return result.trim()
    } catch (error) {
      if (this.abortController?.signal.aborted) return ''
      console.error('Translation error:', error)
      throw error
    } finally {
      this.abortController = null
    }
  }

  abort(): void {
    this.abortController?.abort()
  }
}
