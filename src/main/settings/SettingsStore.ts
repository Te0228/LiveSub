import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs'
import { join, dirname } from 'path'
import { app } from 'electron'
import { AppSettings, DEFAULT_SETTINGS } from '../types'

export class SettingsStore {
  private filePath: string
  private data: AppSettings

  constructor() {
    this.filePath = join(app.getPath('userData'), 'settings.json')
    this.data = this.load()
  }

  get store(): AppSettings {
    return { ...this.data }
  }

  get<K extends keyof AppSettings>(key: K): AppSettings[K] {
    return this.data[key]
  }

  set<K extends keyof AppSettings>(key: K, value: AppSettings[K]): void {
    this.data[key] = value
    this.save()
  }

  setAll(settings: Partial<AppSettings>): void {
    Object.assign(this.data, settings)
    this.save()
  }

  private load(): AppSettings {
    try {
      if (existsSync(this.filePath)) {
        const raw = readFileSync(this.filePath, 'utf-8')
        return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) }
      }
    } catch (error) {
      console.error('Failed to load settings:', error)
    }
    return { ...DEFAULT_SETTINGS }
  }

  private save(): void {
    try {
      const dir = dirname(this.filePath)
      if (!existsSync(dir)) {
        mkdirSync(dir, { recursive: true })
      }
      writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), 'utf-8')
    } catch (error) {
      console.error('Failed to save settings:', error)
    }
  }
}
