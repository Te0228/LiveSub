import { EventEmitter } from 'events'
import { join } from 'path'
import { spawn, ChildProcess } from 'child_process'
import { app } from 'electron'
import { AudioDevice } from '../types'

const SAMPLE_RATE = 16000
const CHANNELS = 1
// Float32 PCM chunk size: 100ms at 16kHz = 1600 samples = 6400 bytes
const CHUNK_BYTES = 1600 * 4

export class AudioCaptureManager extends EventEmitter {
  private captureProcess: ChildProcess | null = null
  private isCapturing = false
  private audioBuffer = Buffer.alloc(0)

  private getBinDir(): string {
    if (app?.isPackaged) {
      return join(process.resourcesPath, 'bin')
    }
    return join(app?.getAppPath() ?? process.cwd(), 'resources', 'bin')
  }

  async listDevices(): Promise<AudioDevice[]> {
    if (process.platform === 'darwin') {
      // On macOS we use ScreenCaptureKit - single "System Audio" virtual device
      return [
        {
          id: 0,
          name: 'System Audio (ScreenCaptureKit)',
          isDefault: true,
          isLoopback: true,
          maxInputChannels: 2,
          maxOutputChannels: 0
        }
      ]
    }

    // Windows: use audify to enumerate WASAPI devices
    try {
      const { RtAudio, RtAudioApi } = await import('audify')
      const rt = new RtAudio(RtAudioApi.WINDOWS_WASAPI)
      const devices: AudioDevice[] = []
      const count = rt.getDeviceCount()
      for (let i = 0; i < count; i++) {
        const info = rt.getDeviceInfo(i)
        devices.push({
          id: i,
          name: info.name,
          isDefault: info.isDefaultInput,
          isLoopback:
            info.name.toLowerCase().includes('loopback') ||
            info.name.toLowerCase().includes('stereo mix') ||
            info.name.toLowerCase().includes('what u hear'),
          maxInputChannels: info.inputChannels,
          maxOutputChannels: info.outputChannels
        })
      }
      return devices.filter((d) => d.maxInputChannels > 0 || d.isLoopback)
    } catch {
      return []
    }
  }

  async startCapture(deviceId: number): Promise<void> {
    if (this.isCapturing) await this.stopCapture()

    if (process.platform === 'darwin') {
      await this.startMacCapture()
    } else if (process.platform === 'win32') {
      await this.startWindowsCapture(deviceId)
    } else {
      throw new Error('Unsupported platform: ' + process.platform)
    }

    this.isCapturing = true
  }

  async stopCapture(): Promise<void> {
    if (!this.isCapturing) return

    if (this.captureProcess) {
      this.captureProcess.kill()
      this.captureProcess = null
    }

    this.isCapturing = false
    this.audioBuffer = Buffer.alloc(0)
    console.log('Audio capture stopped')
  }

  getIsCapturing(): boolean {
    return this.isCapturing
  }

  // macOS: spawn bundled Swift binary that uses ScreenCaptureKit
  private async startMacCapture(): Promise<void> {
    const binaryPath = join(this.getBinDir(), 'mac-audio-capture')

    return new Promise((resolve, reject) => {
      const proc = spawn(binaryPath, [], {
        stdio: ['ignore', 'pipe', 'pipe']
      })

      this.captureProcess = proc

      // Wait for "capturing\n" on stderr before resolving
      let started = false
      proc.stderr?.on('data', (data: Buffer) => {
        const msg = data.toString()
        if (msg.includes('capturing') && !started) {
          started = true
          console.log('macOS system audio capture started via ScreenCaptureKit')
          resolve()
        } else {
          console.error('[mac-audio-capture]', msg.trim())
        }
      })

      proc.stdout?.on('data', (chunk: Buffer) => {
        this.handleRawPCM(chunk)
      })

      proc.on('error', (err) => {
        if (!started) reject(err)
        else console.error('Audio capture process error:', err)
      })

      proc.on('exit', (code) => {
        if (!started) reject(new Error(`mac-audio-capture exited with code ${code}`))
        this.isCapturing = false
        this.captureProcess = null
      })

      // Timeout if not ready within 5 seconds
      setTimeout(() => {
        if (!started) {
          proc.kill()
          reject(new Error('ScreenCaptureKit audio capture timed out. Please grant Screen Recording permission.'))
        }
      }, 5000)
    })
  }

  // Windows: use audify WASAPI loopback
  private async startWindowsCapture(deviceId: number): Promise<void> {
    const { RtAudio, RtAudioApi, RtAudioFormat } = await import('audify')
    const rt = new RtAudio(RtAudioApi.WINDOWS_WASAPI)

    rt.openStream(
      null,
      { deviceId, nChannels: CHANNELS, firstChannel: 0 },
      RtAudioFormat.RTAUDIO_SINT16,
      SAMPLE_RATE,
      SAMPLE_RATE / 10, // 100ms frames
      'RealTimeCaption',
      (pcm: Buffer) => {
        // Convert Int16 to Float32
        const int16 = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.byteLength / 2)
        const float32 = new Float32Array(int16.length)
        for (let i = 0; i < int16.length; i++) float32[i] = int16[i] / 32768.0
        this.emit('audioData', float32)
      },
      null
    )

    rt.start()
    // Store rt so we can stop it later (reuse captureProcess slot via a wrapper)
    this.captureProcess = { kill: () => { rt.stop(); rt.closeStream() } } as unknown as ChildProcess
  }

  // macOS raw Float32 PCM buffer handling (from Swift process stdout)
  private handleRawPCM(chunk: Buffer): void {
    this.audioBuffer = Buffer.concat([this.audioBuffer, chunk])

    while (this.audioBuffer.length >= CHUNK_BYTES) {
      const slice = this.audioBuffer.subarray(0, CHUNK_BYTES)
      this.audioBuffer = this.audioBuffer.subarray(CHUNK_BYTES)

      // Float32 LE directly from ScreenCaptureKit at 16kHz mono
      const float32 = new Float32Array(
        slice.buffer,
        slice.byteOffset,
        slice.byteLength / 4
      )
      this.emit('audioData', float32)
    }
  }
}
