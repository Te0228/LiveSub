import { leadingPhrase } from './Phrases'
import { EventEmitter } from 'events'
import { SherpaStreamingRecognizer } from '../asr/SherpaStreamingRecognizer'
import { StreamingAudio } from '../asr/StreamingAudio'
import { LlamaTranslator } from '../translation/LlamaTranslator'

export interface CaptionEvent {
  segment: number
  original: string
  translated: string
  isFinal: boolean
  reset?: boolean
}

interface Segment {
  id: number
  source: string
  translated: string
  requested: string
  done: boolean
  probe?: string
}

interface Work {
  segment: Segment
  text: string
  final: boolean
}

export interface PipelineConfig {
  llamaUrl: string
  modelDir?: string
  pauseMs?: number
  translator?: Pick<LlamaTranslator, 'translate'>
}

const unfinished = /^(a|the|with|of|in|at|from|and|or|by|for|to|if|as|on|new|an|this|that|every)$/i
const auxiliary =
  /^(not|no|do|does|did|can|could|may|might|has|had|have|is|are|was|were|be|will|would|should|must|getting|going|also|they|without|never|but)$/i

const numberWords = (
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen ' +
  'sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety ' +
  'hundred thousand million billion trillion point'
).split(' ')

/** Partial results can end in the middle of a word. Only expose them as revisable drafts. */
export function draftPrefix(source: string): string {
  const words = source.trim().split(/\s+/)
  while (words.length && unfinished.test(words[words.length - 1])) words.pop()
  if (words.length < 3) return ''
  // A partial token such as "fif" is compatible with fifteen AND fifty. A full
  // number can still acquire a unit. Do not guess either on the user's screen.
  const tail = words[words.length - 1].toLowerCase()
  if (tail.length < 4 || /[0-9]/.test(tail) || numberWords.some((w) => w.startsWith(tail))) return ''
  const end = words[words.length - 1]
  if (auxiliary.test(end) || /n['’]t$/i.test(end)) return ''
  if (words.length === 3 && !/ed$/i.test(end)) return ''
  return words.join(' ')
}

/**
 * Audio continues while a translation runs. At most one draft waits, and
 * completed speech segments take priority over all speculative work.
 */
export class CaptionPipeline extends EventEmitter {
  private readonly recognizer = new SherpaStreamingRecognizer()
  private readonly audio = new StreamingAudio()
  private readonly translator: Pick<LlamaTranslator, 'translate'>
  private sequence = 0
  private current?: Segment
  private draft?: Work
  private finals: Work[] = []
  private active?: { work: Work; controller: AbortController }
  private readonly pauseMs: number
  private readonly prefix = new Float32Array(16000 * 3)
  private used = 0
  private voiced = 0
  private lead = new Float32Array(2560)
  private pendingPhrase = ''
  private sourceWords = 0
  private probe?: Generator<void, string>
  private previous = ''
  private earlier = ''
  private attempts = 0
  private nextTry = 0

  constructor(private config: PipelineConfig) {
    super()
    this.translator = config.translator ?? new LlamaTranslator(config.llamaUrl, { timeoutMs: 4500 })
    this.pauseMs = config.pauseMs ?? 160
    this.recognizer.on('partial', (text) => this.accept(text, false))
    this.recognizer.on('final', (text) => this.accept(text, true))
  }

  async init(): Promise<void> {
    await this.recognizer.init(this.config.modelDir, true)
  }

  feedAudio(frame: Float32Array): void {
    const { pcm, quietMs } = this.audio.process(frame)
    // A long quiet or noisy lead-in can outlast the first probe window.
    if (!this.current && this.used === this.prefix.length) this.resetPreview()
    if (!this.used) {
      // Keep 160 ms of left context. Silence before the speaker starts must not
      // consume the only window in which speculative decoding is allowed.
      let energy = 0
      for (const v of frame) energy += v * v
      this.voiced = energy / 320 > 4e-8 ? this.voiced + 1 : 0
      if (this.voiced >= 3) {
        this.prefix.set(this.lead)
        this.used = this.lead.length
      }
      this.lead.copyWithin(0, 320)
      this.lead.set(pcm, this.lead.length - 320)
    }
    if (this.used && this.used < this.prefix.length) {
      this.prefix.set(pcm, this.used)
      this.used += pcm.length
    }
    this.recognizer.feedAudio(pcm)
    if (quietMs >= this.pauseMs && this.sourceWords >= 3) {
      this.recognizer.flush()
    } else {
      this.tryPreview()
    }
  }

  private resetPreview(): void {
    this.probe = undefined
    this.used = this.nextTry = this.attempts = this.voiced = this.sourceWords = 0
    this.lead.fill(0)
    this.pendingPhrase = ''
    this.previous = this.earlier = ''
  }

  // Speculate only at the beginning of speech and never hold up a final.
  // Two distinct cuts must agree on a phrase compatible with live ASR.
  private tryPreview(): void {
    const seg = this.current
    if (this.active || this.finals.length || this.used < 16 * 440 || this.used >= this.prefix.length) return
    if (!this.probe && this.attempts < 15 && this.used >= this.nextTry) {
      this.attempts++
      this.nextTry = this.used + 16 * 100
      this.probe = this.recognizer.preview(this.prefix.subarray(0, this.used))
    }
    const step = this.probe?.next()
    if (step?.done) {
      this.probe = undefined
      const words = step.value.split(' ')
      const prior = this.previous.split(' ')
      let i = 0
      while (i < words.length && words[i] === prior[i]) i++
      const value = leadingPhrase(words.slice(0, i).join(' '), words[i])
      // A growing token needs one more confirmation unless the next word is audible.
      const boundary =
        i < words.length ||
        (this.earlier + ' ').startsWith(value + ' ') ||
        (value.length >= 8 && /(?:ed|ing|s|ly)$/i.test(value))
      this.pendingPhrase = value && boundary && !/^(?:not|no|never)$/i.test(words[i] ?? '') ? value : ''
      this.earlier = this.previous
      this.previous = step.value
    }
    if (!seg || !this.pendingPhrase) return
    const phrase = this.pendingPhrase
    this.pendingPhrase = ''
    if (phrase.length <= seg.requested.length || phrase === seg.probe) return
    if (!phrase.startsWith(seg.source) && !(seg.source + ' ').startsWith(phrase + ' ')) return
    seg.probe = phrase
    this.draft = { segment: seg, text: phrase, final: false }
    this.pump()
  }

  reset(): void {
    this.resetPreview()
    this.current = undefined
    this.draft = undefined
    this.finals = []
    this.active?.controller.abort()
    this.active = undefined
    this.recognizer.reset()
    this.audio.reset()
    this.emit('caption', {
      segment: ++this.sequence,
      original: '',
      translated: '',
      isFinal: false,
      reset: true
    })
  }

  stop(): void {
    this.reset()
    this.recognizer.stop()
  }

  private publish(segment: Segment, isFinal: boolean): void {
    const original = !isFinal && segment.translated ? segment.requested : segment.source
    this.emit('caption', { segment: segment.id, original, translated: segment.translated, isFinal })
  }

  private accept(source: string, final: boolean): void {
    this.sourceWords = source.trim().split(/\s+/).length
    if (final) this.resetPreview()
    const seg = (this.current ??= {
      id: ++this.sequence,
      source,
      translated: '',
      requested: '',
      done: false
    })
    if (
      (!source.startsWith(seg.source) && source !== seg.requested) ||
      (seg.probe && !seg.probe.startsWith(source) && !source.startsWith(seg.probe)) ||
      (final && seg.probe && !source.startsWith(seg.probe))
    ) {
      seg.translated = ''
      seg.requested = ''
      seg.probe = undefined
    }
    seg.source = source
    this.publish(seg, false)
    if (final) {
      seg.done = true
      this.current = undefined
      this.draft = undefined
      if (/^[\u4e00-\u9fff]/.test(source)) {
        seg.translated = source
        this.publish(seg, true)
        return
      }
      const pending = this.active
      if (pending && !pending.work.final) {
        if (pending.work.segment === seg && pending.work.text === source) {
          pending.work.final = true
          return
        }
        pending.controller.abort()
      }
      if (seg.requested === source && seg.translated) {
        this.publish(seg, true)
        return
      }
      this.finals.push({ segment: seg, text: source, final: true })
    } else {
      // The main decoder can still be catching up to a verified preview.
      if (seg.probe?.startsWith(source)) return
      // A live token can still grow ("foot" → "football"). Only the
      // independent, agreeing probes may use a word without a right boundary.
      const boundary = source.lastIndexOf(' ')
      const confirmed = boundary < 0 ? '' : source.slice(0, boundary)
      const text = draftPrefix(confirmed) || leadingPhrase(confirmed, source.slice(boundary + 1))
      if (text && /^(not|no|never|without)$/i.test(source.slice(boundary + 1))) {
        this.draft = undefined
        return
      }
      if (
        !text ||
        (seg.requested.startsWith(text) && !!seg.translated) ||
        (this.active?.work.segment === seg && this.active.work.text === text)
      ) {
        this.draft = undefined
        return
      }
      this.draft = { segment: seg, text, final: false }
    }
    this.pump()
  }

  private pump(): void {
    if (this.active) return
    const work = this.finals.shift() ?? this.draft
    if (!work) return
    if (work === this.draft) this.draft = undefined
    const controller = new AbortController()
    this.active = { work, controller }
    const seg = work.segment
    const eligible = () =>
      !controller.signal.aborted &&
      (work.final ||
        (!seg.done &&
          (seg.source === work.text ||
            seg.source.startsWith(work.text + ' ') ||
            (seg.probe === work.text && work.text.startsWith(seg.source)))))
    this.translator
      .translate(work.text, undefined, controller.signal)
      .then((text) => {
        if (!eligible()) return
        // Short fragments occasionally trigger a request for more context.
        // Never show a model's commentary as if it came from the speaker.
        if (
          !work.final &&
          (!/[一-鿿]/.test(text) ||
            /^(?:很抱歉|抱歉|无法提供该信息|请提供(?:更多|完整)|请补充)/.test(text) ||
            /(?:\.{3}|…|[被将把与和])。?$/.test(text))
        )
          return
        seg.requested = work.text
        seg.translated = text
        this.publish(seg, work.final)
      })
      .catch(() => {
        if (!eligible() || !work.final) return
        // Keep the source visible on a timeout or an incomplete SSE response.
        seg.translated = ''
        this.publish(seg, true)
        this.emit('unavailable')
      })
      .finally(() => {
        if (this.active?.controller !== controller) return
        this.active = undefined
        this.pump()
      })
  }
}
