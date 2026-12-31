// A long digit-to-particle gap can contain a spoken unit lost by the full
// decode. Confirm it acoustically. Never infer a unit from timing alone.
export async function confirmPercentage(
  text: string,
  tokens: string[] | undefined,
  times: number[] | undefined,
  samples: Float32Array,
  cache: Map<string, boolean>,
  read: (clip: Float32Array) => Promise<string | undefined>
): Promise<string[] | undefined> {
  if (!tokens || !times || tokens.length !== times.length || tokens.join('') !== text) return
  const match = /(?<![\d.,])([1-9]\d?|100)(?=は|が|を|の|に|で|と|も|まで|から)/u.exec(text)
  if (!match) return
  const digits = match[1]
  const end = match.index + digits.length
  let offset = 0
  const index = tokens.findIndex((token) => {
    offset += token.length
    return offset === end
  })
  if (index < 0 || index + 1 >= times.length) return
  const last = times[index]
  const next = times[index + 1]
  const stop = Math.round((next + 0.12) * 16000)
  if (!(next - last >= 0.4 && next - last <= 1.4 && last >= 0 && stop <= samples.length)) return
  const key = [last, next, digits].join(':')
  if (!cache.has(key)) {
    const n = Number(digits)
    const kanji = '〇一二三四五六七八九'
    const tens = n >= 20 && n < 100 ? kanji[Math.floor(n / 10)] : ''
    const written =
      n === 100 ? '百' : tens + (n >= 10 ? '十' : '') + (n % 10 ? kanji[n % 10] : '')
    const spoken = new RegExp(
      `(?:^|[^0-9〇零一二三四五六七八九十百千万億点.,])(?:${digits}|${written})(?:パーセント|%)`,
      'u'
    )
    // Reuse only exact intervals within this utterance. Each probe uses
    // 160 ms of silence on either side of the recorded audio.
    for (const left of [0.46, 0.56]) {
      const start = Math.round((last - left) * 16000)
      if (start < 0) return
      const clip = new Float32Array(stop - start + 5120)
      clip.set(samples.subarray(start, stop), 2560)
      const result = await read(clip)
      if (!result) return
      if (!spoken.test(result.normalize('NFKC'))) {
        cache.set(key, false)
        return
      }
    }
    cache.set(key, true)
  }
  if (!cache.get(key)) return
  const corrected = tokens.slice()
  corrected[index] += '%'
  return corrected
}
