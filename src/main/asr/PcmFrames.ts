/** Reassemble Float32 mono samples from arbitrary stdout chunks, including unaligned slices. */
export class PcmFrames {
  private readonly bytes = new Uint8Array(320 * Float32Array.BYTES_PER_ELEMENT)
  private used = 0

  push(data: Uint8Array, consume: (frame: Float32Array) => void): void {
    for (let offset = 0; offset < data.length;) {
      const count = Math.min(this.bytes.length - this.used, data.length - offset)
      this.bytes.set(data.subarray(offset, offset + count), this.used)
      offset += count
      this.used += count
      if (this.used === this.bytes.length) {
        this.used = 0
        consume(new Float32Array(this.bytes.slice().buffer))
      }
    }
  }
}
