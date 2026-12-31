// A stable-looking pair can be the most recent of several incompatible
// spellings. Keep the history local to one segment and one unshown word.
// The private translation may finish while we wait for disambiguation.
export class JapaneseEvidence {
  private readings: string[] = []

  observe(source: string): void {
    if (!source) {
      this.readings.length = 0
      return
    }
    this.readings.push(source.slice(0, 6))
    if (this.readings.length > 8) this.readings.shift()
  }

  contested(text: string): boolean {
    if (!/^[一-鿿]{2,5}$/.test(text)) return false
    const recent = this.readings
    // Release on a grammatical boundary or sustained convergence. Repeated
    // readings include overlapping audio and are not independent votes.
    const latest = recent[recent.length - 1] ?? ''
    if (latest.startsWith(text) && /^[のにがをではへ]/.test(latest.slice(text.length))) return false
    if (recent.length >= 6 && recent.slice(-6).every(s => s.startsWith(text))) return false
    const rivals = new Set<string>()
    for (const s of recent) {
      const head = s.match(/^[一-鿿]{2,5}/)?.[0]
      if (!head || head.startsWith(text) || text.startsWith(head)) continue
      rivals.add(head)
      if (head[0] === text[0] || rivals.size >= 2) return true
    }
    return false
  }
}
