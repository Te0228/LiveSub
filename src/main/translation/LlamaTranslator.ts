const DEFAULT_SYSTEM =
  '你负责把英文实时字幕译成简体中文。只输出简洁忠实的中文译文。保留否定、时态、修正和专名，数字用阿拉伯数字，百分比用%。原文没说的信息不可补充，遇到半句不要续写。'
const JAPANESE_SYSTEM =
  '把日语字幕翻译成自然、简短的简体中文。只输出译文。保留否定、条件、数字和专名。不要补全半句话，不解释，不回答问题。'
class RepeatedTranslation extends Error {}
const THINK_TAGS = ['<think>', '</think>']

interface LlamaOptions {
  apiKey?: string
  sourceLanguage?: 'en' | 'ja'
  system?: string
  japaneseFallback?: boolean
  maxTokens?: number
  timeoutMs?: number
}

interface StreamChunk {
  error?: unknown
  choices: {
    delta?: {
      content?: string | null
      reasoning_content?: unknown
      reasoning?: unknown
      thinking?: unknown
    } | null
    finish_reason?: string | null
  }[]
}

function localEndpoint(url: string): URL {
  const endpoint = new URL(url)
  if (endpoint.hostname === 'localhost') endpoint.hostname = '127.0.0.1'

  if (
    endpoint.protocol !== 'http:' ||
    !/^(127(?:\.\d{1,3}){3}|\[::1\])$/.test(endpoint.hostname) ||
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash ||
    !['/', '/v1', '/v1/'].includes(endpoint.pathname)
  ) {
    throw new Error('llama-server URL must be an HTTP loopback root or /v1 URL')
  }

  endpoint.pathname = '/v1/chat/completions'
  return endpoint
}

async function* readEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let buffer = ''
  let data: string[] = []

  try {
    while (true) {
      const { done, value } = await reader.read()
      buffer += decoder.decode(value, { stream: !done })

      let lineEnd: number
      while ((lineEnd = buffer.search(/[\r\n]/)) >= 0) {
        const cr = buffer[lineEnd] === '\r'
        if (cr && lineEnd === buffer.length - 1 && !done) break

        const line = buffer.slice(0, lineEnd)
        buffer = buffer.slice(lineEnd + (cr && buffer[lineEnd + 1] === '\n' ? 2 : 1))
        if (line === '') {
          if (data.length) yield data.join('\n')
          data = []
          continue
        }

        const [field] = line.split(':', 1)
        const content = line.slice(field.length + 1).replace(/^ /, '')
        if (field === 'data') data.push(content)
        if (field === 'event' && content === 'error')
          throw new Error('llama-server sent an error event')
      }

      if (done) {
        if (buffer || data.length) throw new Error('llama-server stream ended inside an event')
        return
      }
    }
  } finally {
    try {
      await reader.cancel()
    } catch {
      // Preserve the original stream error if cancellation itself fails.
    } finally {
      reader.releaseLock()
    }
  }
}

function decodeChunk(data: string): StreamChunk {
  const chunk: StreamChunk = JSON.parse(data)
  if (!chunk || typeof chunk !== 'object' || Array.isArray(chunk)) {
    throw new Error('llama-server sent an invalid event')
  }
  if (chunk.error != null) throw new Error('llama-server sent an error event')
  if (!Array.isArray(chunk.choices) || chunk.choices.length > 1) {
    throw new Error('llama-server sent invalid choices')
  }
  return chunk
}

export class LlamaTranslator {
  private readonly endpoint: URL
  private readonly apiKey?: string
  private readonly system: string
  private readonly japaneseFallback: boolean
  private readonly maxTokens: number
  private readonly timeoutMs: number

  constructor(url: string, options: LlamaOptions = {}) {
    this.endpoint = localEndpoint(url)
    this.apiKey = options.apiKey
    this.japaneseFallback = !!options.japaneseFallback
    this.system =
      options.system ?? (options.sourceLanguage === 'ja' ? JAPANESE_SYSTEM : DEFAULT_SYSTEM)
    this.maxTokens = options.maxTokens ?? 96
    this.timeoutMs = options.timeoutMs ?? 35_000
  }

  async translate(
    text: string,
    onText?: (accumulated: string) => void,
    signal?: AbortSignal
  ): Promise<string> {
    const timeout = AbortSignal.timeout(this.timeoutMs)
    const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
    try {
      return await this.request(text, onText, requestSignal, 1)
    } catch (error) {
      // Never replay partially published tokens or extend the original deadline.
      if (onText || !(error instanceof RepeatedTranslation)) throw error
      return this.request(text, undefined, requestSignal, 1.18)
    }
  }

  private async request(
    text: string,
    onText: ((accumulated: string) => void) | undefined,
    requestSignal: AbortSignal,
    repeatPenalty: number
  ): Promise<string> {
    requestSignal.throwIfAborted()

    const response = await fetch(this.endpoint, {
      method: 'POST',
      redirect: 'error',
      signal: requestSignal,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        ...(this.apiKey ? { Authorization: 'Bearer ' + this.apiKey } : {})
      },
      body: JSON.stringify({
        // A different, example-guided request is reserved for a rejected
        // Japanese translation. Forbid kana during the retry, still validate the result.
        ...(this.japaneseFallback
          ? {
              grammar: 'root ::= [^ぁ-ヿㇰ-ㇿｦ-ﾟ\\n]+',
              messages: [
                {
                  role: 'system',
                  content: '把日语译成流畅、简洁的简体中文。保留原文的数字和否定。只写中文译文。'
                },
                { role: 'user', content: '週末には雪が降りませんでした。' },
                { role: 'assistant', content: '周末没有下雪。' },
                { role: 'user', content: '電気自動車は都市の大気汚染を減らすことができます。' },
                { role: 'assistant', content: '电动汽车能减少城市空气污染。' },
                { role: 'user', content: text }
              ]
            }
          : {
              messages: [
                { role: 'system', content: this.system },
                { role: 'user', content: `请翻译成中文：${text}` }
              ]
            }),
        stream: true,
        max_tokens: this.maxTokens,
        temperature: 0.1,
        repeat_penalty: repeatPenalty,
        seed: 42,
        cache_prompt: true,
        chat_template_kwargs: { enable_thinking: false }
      })
    })

    if (!response.ok) {
      await response.body?.cancel()
      throw new Error(`llama-server returned HTTP ${response.status}`)
    }
    const mime = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase()
    if (!response.body || mime !== 'text/event-stream') {
      await response.body?.cancel()
      throw new Error('llama-server response must be an event stream')
    }

    let translation = ''
    let publishedLength = 0
    let stopped = false
    for await (const event of readEvents(response.body)) {
      requestSignal.throwIfAborted()
      if (event === '[DONE]') break
      const { choices } = decodeChunk(event)
      if (!choices.length) continue

      const choice = choices[0]
      if (stopped || !choice || typeof choice !== 'object' || Array.isArray(choice)) {
        throw new Error('llama-server sent an unexpected choice')
      }
      const { delta, finish_reason: reason } = choice
      if (reason != null && reason !== 'stop') {
        throw new Error(
          `llama-server translation ended with finish_reason ${JSON.stringify(reason)}`
        )
      }
      if (delta == null ? reason == null : typeof delta !== 'object' || Array.isArray(delta)) {
        throw new Error('llama-server sent an invalid delta')
      }
      const thinking = [delta?.reasoning_content, delta?.reasoning, delta?.thinking]
      if (thinking.some((value) => value != null && value !== '')) {
        throw new Error('llama-server returned thinking content')
      }

      const content = delta?.content
      if (content != null && typeof content !== 'string') {
        throw new Error('llama-server sent invalid content')
      }
      if (content) {
        translation += content
        if (/(.{2,16})\1{3,}/u.test(translation)) {
          throw new RepeatedTranslation('llama-server repeated a phrase four times')
        }
        const lower = translation.toLowerCase()
        if (THINK_TAGS.some((tag) => lower.includes(tag))) {
          throw new Error('llama-server returned thinking content')
        }

        // Keep a partial tag out of the callback until the next chunk resolves it.
        const tagStart = translation.lastIndexOf('<')
        const possibleTag =
          tagStart >= 0 &&
          THINK_TAGS.some((tag) => tag.startsWith(translation.slice(tagStart).toLowerCase()))
        const safeLength = possibleTag ? tagStart : translation.length
        if (safeLength > publishedLength) {
          onText?.(translation.slice(0, safeLength))
          publishedLength = safeLength
        }
      }
      stopped = reason === 'stop'
    }

    requestSignal.throwIfAborted()
    if (!stopped) throw new Error('llama-server stream ended without finish_reason stop')
    if (!translation.trim()) throw new Error('llama-server returned an empty translation')
    if (translation.length > publishedLength) onText?.(translation)
    requestSignal.throwIfAborted()
    return translation.trim()
  }
}
