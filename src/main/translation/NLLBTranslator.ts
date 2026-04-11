import { join } from 'path'
import { app } from 'electron'

// ISO 639-1 → NLLB FLORES-200 language codes
const LANG_MAP: Record<string, string> = {
  en: 'eng_Latn', ja: 'jpn_Jpan', ko: 'kor_Hang', zh: 'zho_Hans',
  th: 'tha_Thai', vi: 'vie_Latn', id: 'ind_Latn', ms: 'msa_Latn',
  tl: 'tgl_Latn', fr: 'fra_Latn', de: 'deu_Latn', es: 'spa_Latn',
  it: 'ita_Latn', pt: 'por_Latn', ru: 'rus_Cyrl', ar: 'arb_Arab',
  hi: 'hin_Deva', nl: 'nld_Latn', pl: 'pol_Latn', tr: 'tur_Latn',
  sv: 'swe_Latn',
}

const TARGET_LANG = 'zho_Hans'

type TranslationPipeline = (text: string, options: {
  src_lang: string
  tgt_lang: string
}) => Promise<Array<{ translation_text: string }>>

export class NLLBTranslator {
  private pipeline: TranslationPipeline | null = null
  private loading: Promise<void> | null = null

  async init(): Promise<void> {
    if (this.pipeline) return
    if (this.loading) return this.loading
    this.loading = this._load()
    return this.loading
  }

  private async _load(): Promise<void> {
    console.log('[nllb] Loading NLLB-200 model...')
    const t0 = Date.now()

    try {
      const { pipeline, env } = await import('@huggingface/transformers')

      const cacheDir = app?.isPackaged
        ? join(process.resourcesPath, 'models', 'nllb')
        : join(app?.getAppPath() ?? process.cwd(), 'resources', 'models', 'nllb')
      env.cacheDir = cacheDir
      env.backends.onnx.logSeverityLevel = 3

      this.pipeline = (await pipeline('translation', 'Xenova/nllb-200-distilled-600M', {
        device: 'cpu',
        dtype: 'fp32',
      })) as unknown as TranslationPipeline

      console.log(`[nllb] Model loaded in ${Date.now() - t0}ms`)
    } catch (err) {
      console.error('[nllb] Failed to load:', err)
      throw err
    }
  }

  /**
   * Translate text to Chinese.
   * @param text Source text
   * @param sourceLang ISO 639-1 code from Whisper language detection (e.g., 'ja', 'ko', 'en')
   */
  async translate(text: string, sourceLang = 'en'): Promise<string> {
    if (!text.trim()) return ''
    if (!this.pipeline) await this.init()
    if (!this.pipeline) throw new Error('NLLB model not loaded')

    const srcLang = LANG_MAP[sourceLang] ?? LANG_MAP.en
    if (srcLang === TARGET_LANG) return text // already Chinese

    try {
      const t0 = Date.now()
      const result = await this.pipeline(text, { src_lang: srcLang, tgt_lang: TARGET_LANG })
      const translated = result[0]?.translation_text ?? ''
      console.log(`[nllb] ${srcLang}→${TARGET_LANG}: "${text}" → "${translated}" (${Date.now() - t0}ms)`)
      return translated
    } catch (err) {
      console.error('[nllb] Translation error:', err)
      return text
    }
  }
}
