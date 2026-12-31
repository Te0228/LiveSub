import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import { confirmPercentage } from './JapanesePercentage'

const sherpa = require('sherpa-onnx-node')
const FRAME = 320 // 20 ms at 16 kHz
const WINDOW = 500 // 10 s, including left context
const LIMIT = 700 // at most four extra seconds for an unfinished sentence
const LEAD = 8
const FIRST = 14 // 280 ms after the energy gate opens
const PROBE = 32 // 640 ms of real audio before a lexical reading
const PAD = 8 // 160 ms of preview-only right context

interface Job {
  samples: Float32Array
  final: boolean
  generation: number
  percentages: Map<string, boolean>
  recorded: number
  offset: number
}

/**
 * SenseVoice is an utterance model. Re-decode a growing window of past audio
 * off the main thread. Keep only the newest preview and serialize all decodes.
 */
export class JapaneseRecognizer extends EventEmitter {
  private decoder?: InstanceType<typeof sherpa.OfflineRecognizer>
  private readonly audio = new Float32Array(LIMIT * FRAME)
  private readonly energy = new Float32Array(LIMIT)
  private frames = 0
  private silent = 0
  private context = LEAD
  private next = 0
  private quickUntil = 0
  private previewStart = 0
  private lastReading = ''
  private generation = 0
  private percentages = new Map<string, boolean>()
  private busy = false
  private preview?: Job
  private finals: Job[] = []
  private failed = false

  async init(modelDir?: string) {
    const root = app?.isPackaged
      ? join(process.resourcesPath, 'models')
      : join(app?.getAppPath() ?? process.cwd(), 'resources', 'models')
    const dir = modelDir ?? join(root, 'sensevoice-ja')
    const model = join(dir, 'model.int8.onnx')
    const tokens = join(dir, 'tokens.txt')
    if (!existsSync(model) || !existsSync(tokens)) throw new Error('缺少日语识别模型 ' + dir)
    const generation = this.generation
    const decoder = await sherpa.OfflineRecognizer.createAsync({
      featConfig: { sampleRate: 16000, featureDim: 80 },
      modelConfig: {
        senseVoice: { model, language: 'ja', useInverseTextNormalization: true },
        tokens,
        numThreads: 2,
        provider: 'cpu',
        debug: false
      },
      decodingMethod: 'greedy_search'
    })
    if (this.generation === generation) this.decoder = decoder
  }

  // Keep the original waveform for the decoder. Use normalized levels only
  // to detect pauses in both quiet recordings and loud system playback.
  feedAudio(pcm: Float32Array, levels = pcm) {
    if (!this.decoder || this.failed) return
    let power = 0
    for (const x of levels) power += x * x
    power /= FRAME
    const quiet = power < 1e-5
    if (!this.frames && quiet) {
      this.audio.copyWithin(0, FRAME, LEAD * FRAME)
      this.audio.set(pcm, (LEAD - 1) * FRAME)
      return
    }
    if (!this.frames) {
      this.context = LEAD
      this.frames = LEAD
      this.next = LEAD + FIRST
      this.quickUntil = 0
    }
    this.energy[this.frames] = power
    this.audio.set(pcm, this.frames++ * FRAME)
    this.silent = quiet ? this.silent + 1 : 0
    if (this.silent >= 19) {
      if (this.frames - this.context - this.silent >= 8) this.queue(this.frames, true)
      this.frames = this.silent = 0
      this.audio.fill(0, 0, LEAD * FRAME)
    } else if (
      this.frames === LIMIT ||
      (this.frames === WINDOW &&
        (!this.lastReading ||
          /(?:ました|でした|ません|です|ます|[。！？])$/.test(this.lastReading)))
    ) {
      // Keep decoding past the soft limit if speech is in the middle of
      // a clause. An actual pause or a timed sentence boundary still wins.
      // Continuous speech: cut at the lowest-energy 100 ms in the last
      // two seconds. Every sample after the cut goes into the next window.
      let cut = this.frames - 2
      let min = Infinity
      for (let i = this.frames - 100; i <= this.frames - 3; i++) {
        let sum = 0
        for (let k = i - 2; k <= i + 2; k++) sum += this.energy[k]
        if (sum <= min) {
          min = sum
          cut = i
        }
      }
      this.queue(cut, true)
      this.retainTail(cut)
    } else if (this.frames >= this.next && this.silent < 4) {
      // Background sound may have opened the window long before speech.
      // Keep the fast cadence through the first few words, then back off.
      const quick = this.frames < (this.quickUntil || 320)
      // Spend the shortest intervals on the start of a sentence, not its
      // changing tail. The audio buffer itself always keeps the entire prefix.
      const opening = !this.quickUntil || this.frames < this.quickUntil - 30
      // Spend 20 ms steps only where a second reading can confirm a word.
      // The queue still coalesces updates if decoding takes longer.
      const step = opening ? (this.lastReading ? 1 : 2) : 4
      this.next = this.frames + (quick ? step : this.frames < 200 ? 10 : 16)
      this.queue(this.frames, false, quick)
    }
  }

  private queue(end: number, final: boolean, probe = false) {
    // Provide right context to the offline decoder without waiting for future
    // speech. Silence exists only in the temporary preview, never in finals.
    // A long noise lead-in increases offline decoding cost. Until there is
    // a lexical reading, probe the most recent audio. Then freeze that start
    // so the first word cannot slide out of subsequent short probes.
    // Do not discard just the leading context. A full short window keeps
    // the timestamps needed to release a confirmed sentence boundary.
    const start = end <= PROBE + 2 * LEAD ? 0 : end - PROBE
    const anchor = this.quickUntil ? this.previewStart : start
    // Cross-check a bare pair of kanji with more left context and no
    // synthetic endpoint. Never discard the anchored first syllable.
    const check = probe && /^[一-鿿]{2}$/.test(this.lastReading)
    // Once we leave the rapid opening cadence, restore the longer
    // context. A first reading can have selected the wrong homophone.
    // Never slide the start past an earlier syllable or crop a final.
    const revisit = this.quickUntil && end >= this.quickUntil - 30
    const extra = revisit ? 50 - PROBE : check ? LEAD : 0
    const offset = probe ? Math.max(0, anchor - extra) : 0
    const recorded = (end - offset) * FRAME
    const samples = new Float32Array(recorded + (probe && !check ? PAD * FRAME : 0))
    samples.set(this.audio.subarray(offset * FRAME, end * FRAME))
    const job = {
      samples,
      recorded,
      offset,
      generation: this.generation,
      final,
      percentages: this.percentages
    }
    this.preview = undefined
    if (final) {
      this.lastReading = ''
      this.percentages = new Map()
      this.finals.push(job)
    } else this.preview = job
    void this.pump()
  }

  // When speech runs across a sentence boundary, wait for two reads of
  // the ending and a gap between timed tokens. Never cut inside an ITN token.
  private finishSentence(text: string, tokens?: string[], times?: number[]): boolean {
    if (!tokens || !times || tokens.length !== times.length || tokens.join('') !== text)
      return false
    const boundary =
      /^(.{3,}?(?:ました|でした|ません|です|ます))(?=[一-鿿ァ-ヶ]|これ|それ|そして|しかし)/u.exec(
        text
      )?.[1]
    if (!boundary || !this.lastReading.startsWith(boundary)) return false
    let size = 0
    for (let i = 0; i + 1 < tokens.length; i++) {
      size += tokens[i].length
      if (size !== boundary.length) continue
      const gap = times[i + 1] - times[i]
      if (!(gap >= 0.18 && gap <= 0.8)) return false
      // Split in the quietest frame after the ending, retaining the entire tail.
      const begin = Math.ceil((times[i] + 0.06) * 50)
      const end = Math.floor((times[i + 1] - 0.04) * 50)
      if (begin <= this.context || begin > end || end >= this.frames) return false
      let cut = begin
      for (let k = begin + 1; k <= end; k++) if (this.energy[k] < this.energy[cut]) cut = k
      this.preview = undefined
      this.lastReading = ''
      this.retainTail(cut)
      this.emit('final', boundary)
      return true
    }
    return false
  }

  private retainTail(cut: number) {
    this.percentages = new Map()
    this.audio.copyWithin(0, cut * FRAME)
    this.energy.copyWithin(0, cut)
    this.frames -= cut
    this.context = 0
    this.silent = Math.min(this.silent, this.frames)
    this.next = Math.max(FIRST, this.frames)
    this.quickUntil = 0
  }

  private async pump() {
    if (!this.decoder || this.busy || this.failed) return
    const job = this.finals.shift() ?? this.preview
    if (!job) return
    if (!job.final) this.preview = undefined
    this.busy = true
    try {
      const decoder = this.decoder
      const stream = decoder.createStream()
      stream.acceptWaveform({ sampleRate: 16000, samples: job.samples })
      const result = await decoder.decodeAsync(stream)
      if (job.generation !== this.generation) return
      const speech = !result.event || /Speech|UNK/.test(result.event)
      let text = speech ? (result.text ?? '').trim() : ''
      let tokens = result.tokens
      if (!job.offset && /\d/.test(text) && (job.final || !this.finals.length)) {
        const confirmed = await confirmPercentage(
          text,
          tokens,
          result.timestamps,
          job.samples.subarray(0, job.recorded),
          job.percentages,
          async (samples) => {
            if (job.generation !== this.generation || (!job.final && this.finals.length)) return
            const part = decoder.createStream()
            part.acceptWaveform({ sampleRate: 16000, samples })
            const reading = await decoder.decodeAsync(part)
            if (!reading.event || /Speech|UNK/.test(reading.event)) return reading.text
          }
        )
        if (job.generation !== this.generation) return
        if (confirmed) {
          text = confirmed.join('')
          tokens = confirmed
        }
      }
      if (job.final) this.emit('final', text)
      else if (!this.finals.length) {
        // Only a full decode has timestamps relative to the original buffer.
        if (!job.offset && this.finishSentence(text, tokens, result.timestamps)) return
        // A single short filler can be a decoder artefact in room noise.
        // It must not use up the fast cadence before the speaker starts.
        const shortKana = /^[ぁ-ん]{2}$/.test(text)
        const anchored =
          !shortKana || (this.lastReading === text && !/^(はい|ああ|ええ|うん|いい)$/.test(text))
        this.lastReading = text
        if (!this.quickUntil && anchored && /[ぁ-んァ-ヶ一-鿿0-9]{2}/.test(text)) {
          this.quickUntil = Math.min(320, this.frames + 50)
          this.previewStart = job.offset
        }
        this.emit('partial', text)
      }
    } catch (error) {
      if (job.generation === this.generation) {
        this.failed = true
        this.emit('recognition-error', error)
      }
    } finally {
      this.busy = false
      void this.pump()
    }
  }

  reset() {
    this.generation++
    this.percentages = new Map()
    this.preview = undefined
    this.finals = []
    this.frames = this.silent = this.next = this.quickUntil = 0
    this.lastReading = ''
    this.failed = false
    this.audio.fill(0)
  }

  stop() {
    this.reset()
    this.decoder = undefined
  }
}
