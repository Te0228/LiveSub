import { EventEmitter } from 'events'
import { join } from 'path'
import { existsSync } from 'fs'
import { app } from 'electron'

// sherpa-onnx-node is a CommonJS native addon
// eslint-disable-next-line @typescript-eslint/no-var-requires
const sherpa = require('sherpa-onnx-node')

/**
 * Real-time streaming ASR using sherpa-onnx OnlineRecognizer.
 *
 * Audio goes in frame-by-frame, text comes out token-by-token.
 * No chunking, no HTTP, no waiting for silence.
 *
 * Events:
 * - 'partial' (text: string) — live partial result, updates every few frames
 * - 'final' (text: string) — endpoint detected, sentence complete
 */
export class SherpaStreamingRecognizer extends EventEmitter {
  private recognizer: InstanceType<typeof sherpa.OnlineRecognizer> | null = null
  private stream: InstanceType<typeof sherpa.OnlineStream> | null = null
  private lastText = ''

  private getModelsDir(): string {
    if (app?.isPackaged) return join(process.resourcesPath, 'models')
    return join(app?.getAppPath() ?? process.cwd(), 'resources', 'models')
  }

  async init(modelDir?: string): Promise<void> {
    const dir = modelDir ?? join(this.getModelsDir(), 'sherpa-streaming-zh-en')

    const encoder = join(dir, 'encoder-epoch-99-avg-1.onnx')
    const decoder = join(dir, 'decoder-epoch-99-avg-1.onnx')
    const joiner = join(dir, 'joiner-epoch-99-avg-1.onnx')
    const tokens = join(dir, 'tokens.txt')

    for (const f of [encoder, decoder, joiner, tokens]) {
      if (!existsSync(f)) {
        throw new Error(`Model file not found: ${f}\nRun: bash scripts/download-streaming-model.sh`)
      }
    }

    console.log('[sherpa] Loading streaming model...')

    this.recognizer = new sherpa.OnlineRecognizer({
      modelConfig: {
        transducer: { encoder, decoder, joiner },
        tokens,
        numThreads: 2,
        provider: 'cpu',
        debug: false,
      },
      featConfig: {
        sampleRate: 16000,
        featureDim: 80,
      },
      decodingMethod: 'greedy_search',
      enableEndpoint: true,
      // Endpoint detection rules:
      // rule1: X seconds of trailing silence after some speech → endpoint
      rule1MinTrailingSilence: 0.6,
      // rule2: X seconds of trailing silence after long speech → endpoint
      rule2MinTrailingSilence: 0.4,
      // rule3: if utterance exceeds X seconds, force endpoint
      rule3MinUtteranceLength: 10,
    })

    this.stream = this.recognizer.createStream()
    console.log('[sherpa] Streaming recognizer ready')
  }

  /**
   * Feed raw PCM audio. Call this continuously with audio frames.
   * Emits 'partial' and 'final' events as text is recognized.
   */
  feedAudio(pcm: Float32Array): void {
    if (!this.recognizer || !this.stream) return

    // Feed audio to the stream
    this.stream.acceptWaveform({ samples: pcm, sampleRate: 16000 })

    // Decode all available frames
    while (this.recognizer.isReady(this.stream)) {
      this.recognizer.decode(this.stream)
    }

    // Get current result
    const result = this.recognizer.getResult(this.stream)
    const raw = (result.text ?? '').trim()
    // Model outputs uppercase English — normalize to lowercase (no effect on CJK)
    const text = this.normalizeCase(raw)

    // Emit partial if text changed
    if (text && text !== this.lastText) {
      this.lastText = text
      this.emit('partial', text)
    }

    // Check for endpoint (sentence boundary)
    if (this.recognizer.isEndpoint(this.stream)) {
      if (text) {
        this.emit('final', text)
      }
      this.recognizer.reset(this.stream)
      this.lastText = ''
    }
  }

  stop(): void {
    this.stream = null
    this.recognizer = null
  }

  /** Lowercase English while preserving CJK and capitalizing sentence starts */
  private normalizeCase(text: string): string {
    // Lowercase everything first
    let result = text.toLowerCase()
    // Capitalize first letter and after sentence-ending punctuation
    result = result.replace(/(^|[.!?。！？]\s*)([a-z])/g, (_, pre, ch) => pre + ch.toUpperCase())
    return result
  }
}
