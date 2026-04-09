import { join } from 'path'
import { existsSync, readdirSync, statSync } from 'fs'
import { app } from 'electron'
import { TranscriptionResult } from '../types'

export class WhisperManager {
  private modelPath: string | null = null
  private isLoaded = false

  getModelsDir(): string {
    if (app?.isPackaged) {
      return join(process.resourcesPath, 'models')
    }
    return join(app?.getAppPath() ?? process.cwd(), 'resources', 'models')
  }

  listModels(): Array<{ name: string; path: string; size: number }> {
    const modelsDir = this.getModelsDir()
    if (!existsSync(modelsDir)) return []

    return readdirSync(modelsDir)
      .filter((f) => f.startsWith('ggml-') && f.endsWith('.bin'))
      .map((f) => ({
        name: f.replace('ggml-', '').replace('.bin', ''),
        path: join(modelsDir, f),
        size: statSync(join(modelsDir, f)).size
      }))
  }

  async loadModel(modelName: string): Promise<void> {
    const modelsDir = this.getModelsDir()
    const modelFile = `ggml-${modelName}.bin`
    const fullPath = join(modelsDir, modelFile)

    if (!existsSync(fullPath)) {
      throw new Error(
        `模型文件未找到: ${fullPath}\n请将 Whisper GGML 模型文件放到 resources/models/ 目录`
      )
    }

    // Verify the addon can load by doing a quick require check
    try {
      require('@kutalia/whisper-node-addon')
      this.modelPath = fullPath
      this.isLoaded = true
      console.log(`Whisper model ready: ${modelName} (${fullPath})`)
    } catch (error) {
      throw new Error(`Failed to load whisper native addon: ${error}`)
    }
  }

  async transcribe(
    pcm: Float32Array,
    options: { language?: string } = {}
  ): Promise<TranscriptionResult> {
    if (!this.isLoaded || !this.modelPath) {
      throw new Error('Whisper 模型未加载')
    }

    try {
      const { transcribe } = require('@kutalia/whisper-node-addon')
      const result = await transcribe({
        model: this.modelPath,
        pcmf32: pcm,
        language: options.language ?? 'en',
        translate: false,
        no_timestamps: false,
        no_prints: true,
        use_gpu: true,
        flash_attn: false,
      })

      // result format: { transcription: [[start_str, end_str, text], ...] }
      const raw = (result as { transcription: Array<[string, string, string]> }).transcription ?? []
      const segments = raw.map(([, , text]) => ({
        start: 0,
        end: 0,
        text: text.trim()
      }))
      const fullText = segments.map((s) => s.text).join(' ').trim()

      return { text: fullText, segments, language: options.language }
    } catch (error) {
      console.error('Whisper transcription error:', error)
      throw error
    }
  }

  isModelLoaded(): boolean {
    return this.isLoaded
  }

  unload(): void {
    this.modelPath = null
    this.isLoaded = false
  }
}
