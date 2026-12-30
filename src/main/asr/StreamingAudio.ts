/** Causal peak controller. Input blocks are 20 ms of mono PCM at 16 kHz. */
export class StreamingAudio {
  private peak = 0
  private quietFrames = 0
  private static readonly release = Math.exp(-0.02 / 2)

  reset(): void {
    this.peak = 0
    this.quietFrames = 0
  }

  process(samples: Float32Array): { pcm: Float32Array; quietMs: number } {
    if (samples.length !== 320) throw new RangeError('Expected 320 samples at 16 kHz')
    let peak = this.peak * StreamingAudio.release
    const pcm = new Float32Array(samples.length)
    for (let i = 0; i < samples.length; i++) {
      const v = Number.isFinite(samples[i]) ? samples[i] : 0
      peak = Math.max(peak, Math.abs(v))
      pcm[i] = v
    }
    this.peak = peak
    const gain = Math.min(64, 0.7 / Math.max(peak, 1e-8))
    let energy = 0
    for (let i = 0; i < pcm.length; i++) {
      pcm[i] *= gain
      energy += pcm[i] * pcm[i]
    }
    // Only near-silence (< -70 dBFS) gets a fast cut. Leave breathing and noise to the decoder.
    this.quietFrames = energy / samples.length < 1e-7 ? this.quietFrames + 1 : 0
    return { pcm, quietMs: this.quietFrames * 20 }
  }
}
