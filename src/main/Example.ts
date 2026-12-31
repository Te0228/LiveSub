import { readFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import type { CaptionPipeline } from './pipeline/CaptionPipeline'

// FLEURS en 1746 / ja 1894, mono float32, 16 kHz. The example uses the production pipeline,
// with no screen capture permission and no transcript as input.
export async function playExample(
  filename: string,
  pipeline: CaptionPipeline,
  signal: AbortSignal,
  silent: boolean
) {
  const wav = readFileSync(filename)
  const data = wav.indexOf('data', 12)
  if (
    data < 0 ||
    wav.readUInt16LE(22) !== 1 ||
    wav.readUInt32LE(24) !== 16000 ||
    wav.readUInt16LE(34) !== 32
  )
    throw new Error('示例音频格式不正确')
  const raw = wav.subarray(data + 8, data + 8 + wav.readUInt32LE(data + 4))
  const pcm = new Float32Array(320 * (Math.ceil(raw.length / 1280) + 75))
  for (let i = 0; i < raw.length; i += 4) pcm[i / 4] = raw.readFloatLE(i)

  const audio = silent ? undefined : spawn('/usr/bin/afplay', [filename], { stdio: 'ignore' })
  let failed = false
  audio?.on('error', () => {
    failed = true
  })
  audio?.on('exit', (code) => {
    if (code !== 0) failed = true
  })
  try {
    const start = performance.now()
    for (let i = 0; i < pcm.length; i += 320) {
      await sleep(Math.max(0, start + (i + 320) / 16 - performance.now()), undefined, { signal })
      if (failed) throw new Error('无法播放示例音频')
      pipeline.feedAudio(pcm.subarray(i, i + 320))
    }
  } finally {
    if (audio?.exitCode === null) audio.kill()
  }
}
