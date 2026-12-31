import { JapaneseEvidence } from './JapaneseEvidence'
import { agreedOpening, alignWeekday, datedTopic, japaneseOpening, sustainedOpening } from './JapaneseOpening'
import { JapaneseRecognizer } from '../asr/JapaneseRecognizer'
import {
  agreedJapaneseHead,
  confirmJapaneseTopic,
  expandedJapaneseDraft,
  invalidJapaneseTranslation,
  isJapanesePhrase,
  JapaneseNumbers,
  japaneseDraft,
  japaneseRegion,
  japaneseInput,
  rephrasedDraft,
  simplifyJapaneseTranslation,
  singleJapaneseNoun,
  usefulJapaneseUpdate,
  wordForEarlyCheck
} from './Japanese'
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
  sourceLanguage?: 'ja'
}

interface Segment {
  id: number
  source: string
  translated: string
  requested: string
  done: boolean
  probe?: string
  displayedSource?: string
  lastAttempt?: string
  evidence?: JapaneseEvidence
  numbers?: JapaneseNumbers
  draftOnly?: boolean
  probedTopic?: boolean
  prefetched?: number
  repetitions?: number
  localOpening?: boolean
}

interface Work {
  segment: Segment
  text: string
  final: boolean
  sustained?: string
  probing?: boolean
}

export interface PipelineConfig {
  llamaUrl: string
  llamaApiKey?: string
  sourceLanguage?: 'en' | 'ja'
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
  if (tail.length < 4 || /[0-9]/.test(tail) || numberWords.some((w) => w.startsWith(tail)))
    return ''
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
  private readonly japanese?: JapaneseRecognizer
  private readonly audio = new StreamingAudio()
  private readonly translator: Pick<LlamaTranslator, 'translate'>
  private readonly phraseTranslator?: Pick<LlamaTranslator, 'translate'>
  private readonly nounTranslator?: Pick<LlamaTranslator, 'translate'>
  private readonly japaneseRetry?: Pick<LlamaTranslator, 'translate'>
  private readonly personContext?: Pick<LlamaTranslator, 'translate'>
  private readonly personName?: Pick<LlamaTranslator, 'translate'>
  private tentative?: {
    segment: Segment
    text: string
    controller: AbortController
    result: Promise<string>
    interruptions: number
    preview?: { word?: string; onWord?: (word: string) => void }
  }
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
    if (config.sourceLanguage === 'ja') this.japanese = new JapaneseRecognizer()
    this.translator =
      config.translator ??
      new LlamaTranslator(config.llamaUrl, {
        apiKey: config.llamaApiKey,
        sourceLanguage: config.sourceLanguage,
        timeoutMs: 4500
      })
    if (this.japanese && !config.translator) {
      this.phraseTranslator = new LlamaTranslator(config.llamaUrl, {
        apiKey: config.llamaApiKey,
        system:
          '将日语词组译成简体中文，只输出中文词组。例如“駅の前で”译为“车站前”，“来週の会議は”译为“下周的会议”。不要解释或续写。',
        timeoutMs: 1500
      })
      this.nounTranslator = new LlamaTranslator(config.llamaUrl, {
        apiKey: config.llamaApiKey,
        system: '将日语名词翻译成现代汉语常用词。例如：道→道路，星→星星，歯→牙齿。只写译文。',
        timeoutMs: 1000
      })
      this.japaneseRetry = new LlamaTranslator(config.llamaUrl, {
        apiKey: config.llamaApiKey,
        japaneseFallback: true,
        timeoutMs: 1500
      })
      this.personContext = new LlamaTranslator(config.llamaUrl, {
        apiKey: config.llamaApiKey,
        system: '日语片段中的片假名是人名。请用简体中文音译这个人名。只写中文姓名，省略代词、助词和标点，不续写句子。'
      })
      this.personName = new LlamaTranslator(config.llamaUrl, {
        apiKey: config.llamaApiKey,
        system: '把日语人名音译成中文。只写人名。'
      })
    }
    this.pauseMs = config.pauseMs ?? 160
    const recognizer = this.japanese ?? this.recognizer
    recognizer.on('recognition-error', (error) => this.emit('recognition-error', error))
    recognizer.on('partial', (text) => this.accept(text, false))
    recognizer.on('final', (text) => this.accept(text, true))
  }

  async init(): Promise<void> {
    if (this.japanese) return this.japanese.init(this.config.modelDir)
    await this.recognizer.init(this.config.modelDir, true)
  }

  feedAudio(frame: Float32Array): void {
    const { pcm, quietMs } = this.audio.process(frame)
    if (this.japanese) return this.japanese.feedAudio(frame, pcm)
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
    if (
      this.active ||
      this.finals.length ||
      this.used < 16 * 440 ||
      this.used >= this.prefix.length
    )
      return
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
      this.pendingPhrase =
        value && boundary && !/^(?:not|no|never)$/i.test(words[i] ?? '') ? value : ''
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
    this.tentative?.controller.abort()
    this.tentative = undefined
    this.active?.controller.abort()
    this.active = undefined
    this.japanese?.reset()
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
    this.japanese?.stop()
    this.recognizer.stop()
  }

  private publish(segment: Segment, isFinal: boolean): void {
    const original = !isFinal && segment.translated ? segment.requested : segment.source
    this.emit('caption', {
      segment: segment.id,
      original,
      translated: segment.translated,
      isFinal,
      ...(this.japanese ? { sourceLanguage: 'ja' } : {})
    })
  }

  private accept(source: string, final: boolean): void {
    const previous = this.current?.source ?? ''
    // SenseVoice sometimes hears a single lower-case Latin letter in
    // trailing room noise. It must not supersede an earlier valid caption.
    if (this.japanese && /^[a-z]$/.test(source)) source = ''
    if (this.tentative && (final || !source)) {
      this.tentative.controller.abort()
      this.tentative = undefined
    }
    if (this.japanese && !source) {
      this.draft = undefined
      if (this.current) {
        this.current.evidence = undefined
        this.current.source = ''
        this.current.translated = this.current.requested = ''
        if (final) {
          this.current.done = true
          const visible = !!this.current.displayedSource
          this.current = undefined
          if (!visible) return
          this.emit('caption', {
            segment: ++this.sequence,
            original: '',
            translated: '',
            isFinal: false,
            reset: true
          })
        }
      }
      return
    }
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
      (!source.startsWith(seg.source) &&
        source !== seg.requested &&
        !(this.japanese && seg.requested && source.startsWith(seg.requested))) ||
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
      if (!this.japanese && /^[\u4e00-\u9fff]/.test(source)) {
        seg.translated = source
        this.publish(seg, true)
        return
      }
      const pending = this.active
      if (pending && !pending.work.final) {
        if (
          pending.work.segment === seg &&
          pending.work.text === source &&
          !pending.work.probing &&
          !(this.japanese && (pending.work.sustained || japaneseOpening(source) || datedTopic(source) || singleJapaneseNoun(source)))
        ) {
          pending.work.final = true
          return
        }
        pending.controller.abort()
      }
      if (seg.requested === source && seg.translated && !seg.draftOnly) {
        this.publish(seg, true)
        return
      }
      this.finals.push({ segment: seg, text: source, final: true })
    } else if (this.japanese) {
      seg.numbers ??= new JapaneseNumbers()
      seg.numbers.observe(source)
      if (!seg.displayedSource) (seg.evidence ??= new JapaneseEvidence()).observe(source)
      seg.repetitions = source === previous ? (seg.repetitions ?? 0) + 1 : 1
      const opening =
        (!seg.displayedSource || seg.localOpening) && agreedOpening(previous, source, seg.repetitions)
      const text =
        (opening && !(opening === seg.displayedSource && /^[0-9]+(?:ある|いる)$/.test(opening)) ? opening : '') ||
        japaneseDraft(previous, source) ||
        (!seg.displayedSource ? agreedJapaneseHead(previous, source) : '')
      const pending = this.active?.work
      // A corrected recognition tail can invalidate requested while the
      // longer translation is still on screen. Track displayed text separately.
      const current =
        pending?.segment === seg && source.startsWith(pending.text)
          ? pending.text
          : (seg.displayedSource ?? '')
      // A short deictic may become a connective or acquire a plural suffix.
      // Let a confirmed, more specific reading replace it immediately.
      const refinement =
        !!opening && seg.localOpening && !!current && text.startsWith(current) &&
        text !== current && japaneseOpening(text) !== seg.translated
      const covered = text === seg.lastAttempt || (!refinement && !usefulJapaneseUpdate(current, text))
      const contested = !seg.displayedSource && seg.evidence?.contested(text)
      this.draft = text && !covered && !contested
        ? { segment: seg, text, final: false, sustained: opening ? sustainedOpening(source, seg.repetitions) : undefined }
        : undefined
      // Overlap generation with the second acoustic read. Never publish
      // a speculative result until the normal agreement check selects it.
      if (this.tentative && this.draft?.text !== this.tentative.text) {
        // A brief kana-only alternative can oscillate with a noun. Keep
        // one private result across at most three such reads. It still
        // needs two *consecutive* agreeing reads to enter the draft queue.
        const candidate = this.tentative
        const transient =
          !this.draft && !pending && candidate.segment === seg &&
          (source === candidate.text || (/^[ぁ-ん]{1,3}$/.test(source) && ++candidate.interruptions <= 3))
        if (!transient) {
          candidate.controller.abort()
          this.tentative = undefined
        }
      }
      const noun = singleJapaneseNoun(source)
      const prefetch = noun ? this.nounTranslator : this.phraseTranslator
      if (
        prefetch && !this.tentative && !this.draft && !pending && !this.finals.length &&
        (seg.prefetched ?? 0) < 2 && !seg.displayedSource && (noun || /^[一-鿿]{2,5}$/.test(source)) &&
        !japaneseOpening(source) && japaneseDraft(source, source) === source
      ) {
        // Allow one replacement after a revised first reading, never a queue.
        seg.prefetched = (seg.prefetched ?? 0) + 1
        const controller = new AbortController()
        const expected = !noun && wordForEarlyCheck(source)
        const preview: { word?: string; onWord?: (word: string) => void } = {}
        const onText = expected
          ? (generated: string) => {
              if (controller.signal.aborted) return
              // Hold the model output privately until a second acoustic
              // read selects this exact word. No arbitrary SSE fragments.
              preview.word = generated === expected ? generated : undefined
              if (preview.word) preview.onWord?.(preview.word)
            }
          : undefined
        const result = prefetch.translate(noun ?? source, onText, controller.signal)
        // An unconfirmed request can reject before a consumer exists.
        result.catch(() => {})
        this.tentative = { segment: seg, text: source, controller, result, interruptions: 0, preview }
      }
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
    const ready =
      !work.final && this.tentative?.segment === work.segment && this.tentative.text === work.text
        ? this.tentative
        : undefined
    if (!ready) this.tentative?.controller.abort()
    this.tentative = undefined
    const controller = ready?.controller ?? new AbortController()
    this.active = { work, controller }
    const seg = work.segment
    const eligible = () =>
      !controller.signal.aborted &&
      (work.final ||
        (!seg.done &&
          (seg.source === work.text ||
            seg.source.startsWith(this.japanese ? work.text : work.text + ' ') ||
            (seg.probe === work.text && work.text.startsWith(seg.source)))))
    const phrase = !!this.japanese && !work.final && isJapanesePhrase(work.text)
    const single = phrase && this.nounTranslator ? singleJapaneseNoun(work.text) : undefined
    const translator = single ? this.nounTranslator! : phrase && this.phraseTranslator ? this.phraseTranslator : this.translator
    if (this.japanese && !work.final) seg.lastAttempt = work.text
    const opening =
      phrase && (!seg.displayedSource || seg.localOpening)
        ? work.sustained ?? japaneseOpening(work.text)
        : undefined
    const region = phrase ? japaneseRegion(work.text) : undefined
    const input = this.japanese ? japaneseInput(work.text) : work.text
    const dated = phrase ? datedTopic(work.text) : undefined
    const direct = opening ?? region
    let provisional = false
    if (ready?.preview && !direct) {
      const show = (word: string) => {
        if (work.final || !eligible() || seg.displayedSource || this.finals.length || this.draft)
          return
        provisional = true
        seg.requested = seg.displayedSource = work.text
        seg.draftOnly = true
        seg.translated = word
        this.publish(seg, false)
      }
      ready.preview.onWord = show
      if (ready.preview.word) show(ready.preview.word)
    }
    const translation = direct
      ? Promise.resolve(direct)
      : (ready?.result ?? translator.translate(single ?? dated?.noun ?? input, undefined, controller.signal))
    translation
      .then(async (text) => {
        if (!eligible()) {
          // A temporary homophone may have invalidated the draft mid-flight.
          // A future pair of agreeing reads can authorize a new request.
          if (this.japanese && !seg.done && !seg.source.startsWith(work.text))
            seg.lastAttempt = undefined
          return
        }
        if (single && !/^[一-鿿]{1,4}$/.test(text.trim())) return
        let topicOnly = !!single
        if (dated) {
          const word = text.trim().replace(/[。.]$/, '')
          if (!/^[一-鿿]{2,8}$/.test(word) || word.length > dated.noun.length + 2) return
          text = dated.date + '，' + word
          topicOnly = true
        }
        // A small phrase model sometimes copies the input verbatim. Try the
        // regular prompt once for a missing first draft if no fresher work waits.
        if (
          phrase &&
          !work.final &&
          !seg.displayedSource &&
          !this.finals.length &&
          !this.draft &&
          this.phraseTranslator &&
          /[ぁ-んァ-ヶ]/.test(text)
        ) {
          const first = text.trim()
          const echo = first === work.text
          text = await this.translator.translate(input, undefined, controller.signal)
          if (!eligible()) return
          const waiting = () =>
            eligible() && !work.final && !this.finals.length && !this.draft
          const topic =
            echo &&
            text.trim() === work.text &&
            /^[一-鿿]{2,4}は$/.test(work.text) &&
            !/[一二三四五六七八九十百千万億兆零〇]/.test(work.text)
          // If both prompts copied a pronoun and a name verbatim (possibly
          // losing は), check the same name in context and in isolation.
          // Never infer a name from a bare loanword or a partial spelling.
          const person = /^(彼女?)([ァ-ヶ][ァ-ヶー]{2,10})は$/.exec(work.text)
          const copied = (value: string) =>
            value === work.text || value === work.text.slice(0, -1)
          const contextual = this.personContext
          const isolated = this.personName
          const name = person && contextual && isolated && copied(first) && copied(text.trim())
          if ((topic || name) && !seg.probedTopic && waiting()) {
            seg.probedTopic = true
            work.probing = true
            const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(650)])
            const valid = () => !signal.aborted && waiting()
            try {
              let word: string | undefined
              if (name && person && contextual && isolated) {
                const marked = person[1] + '（' + person[2] + '）は'
                const guess = (await contextual.translate(marked, undefined, signal)).trim()
                if (valid() && /^[一-鿿]{2,8}$/.test(guess) &&
                    !/^(?:彼|他|她|无法|不能|不确定|请|抱歉)|[是叫]$/.test(guess)) {
                  const check = await isolated.translate(person[2], undefined, signal)
                  if (check.trim() === guess) word = guess
                }
              } else {
                word = await confirmJapaneseTopic(
                  work.text,
                  (prompt) => this.translator.translate(prompt, undefined, signal),
                  valid
                )
              }
              // The last check can finish while a longer translation is
              // queued. A matching continuation still supports this name.
              // Don't start extra work or consume that queued continuation.
              const continued = () =>
                name &&
                !signal.aborted &&
                eligible() &&
                !work.final &&
                !this.finals.length &&
                this.draft?.segment === seg &&
                this.draft.text.startsWith(work.text)
              if (word && (valid() || continued())) {
                text = word
                topicOnly = true
              }
            } catch {
              // Keep the original failure if the optional probe times out.
            }
            if (!eligible()) return
          }
        }
        // When a longer clause is copied verbatim a short first draft
        // can stall for seconds. Allow one interruptible, validated retry.
        if (
          this.japaneseRetry &&
          !work.final &&
          !this.finals.length &&
          !this.draft &&
          seg.displayedSource &&
          work.text.length >= seg.displayedSource.length + 7 &&
          /[ぁ-んァ-ヶ]/.test(text)
        ) {
          text = await this.japaneseRetry.translate(input, undefined, controller.signal)
          if (!eligible()) return
        }
        if (
          this.japanese &&
          (invalidJapaneseTranslation(work.text, text) ||
            (phrase && expandedJapaneseDraft(work.text, text)))
        ) {
          if (!work.final) return
          // Do not delay a queued final for the sake of a second attempt.
          if (this.japaneseRetry && !this.finals.length) {
            try {
              text = await this.japaneseRetry.translate(input, undefined, controller.signal)
            } catch {
              // Fall back to the source below if the second translation failed.
            }
            if (!eligible()) return
          }
          if (invalidJapaneseTranslation(work.text, text)) {
            seg.translated = ''
            this.publish(seg, true)
            return
          }
        }
        // Short fragments occasionally trigger a request for more context.
        // Never show a model's commentary as if it came from the speaker.
        if (
          !work.final &&
          (!/[一-鿿]/.test(text) ||
            /^(?:很抱歉|抱歉|无法提供该信息|请提供(?:更多|完整)|请补充)/.test(text) ||
            /(?:\.{3}|…|[被将把与和])。?$/.test(text))
        )
          return
        if (this.japanese) {
          text = alignWeekday(work.text, simplifyJapaneseTranslation(text))
          if (input !== work.text) text = text.replace(/([一-鿿]{2,})[（(]\1[）)]/gu, '$1')
          if (
            !work.final &&
            seg.requested &&
            work.text.startsWith(seg.requested) &&
            rephrasedDraft(seg.translated, text, work.text)
          )
            return
          const shown = work.final ? text : (seg.numbers?.preview(work.text, text) ?? text)
          if (!shown || (opening && shown === '共有…')) return
          seg.localOpening = !!opening
          seg.draftOnly = shown !== text || topicOnly || !!opening
          text = shown
          seg.displayedSource = work.text
        }
        const unchanged = provisional && text === seg.translated && !work.final
        provisional = false
        seg.requested = work.text
        seg.translated = text
        if (!unchanged) this.publish(seg, work.final)
      })
      .catch(() => {
        if (!eligible() || !work.final) return
        // Keep the source visible on a timeout or an incomplete SSE response.
        seg.translated = ''
        this.publish(seg, true)
        this.emit('unavailable')
      })
      .finally(() => {
        if (ready?.preview) ready.preview.onWord = undefined
        if (this.active?.controller !== controller) return
        // A malformed completion or a correction cannot leave a speculative
        // word on screen after its evidence was withdrawn.
        if (provisional && this.current === seg && !seg.done && !controller.signal.aborted) {
          seg.requested = seg.translated = ''
          seg.displayedSource = seg.lastAttempt = undefined
          this.emit('caption', {
            segment: seg.id,
            original: '',
            translated: '',
            isFinal: false,
            reset: true
          })
        }
        this.active = undefined
        this.pump()
      })
  }
}
