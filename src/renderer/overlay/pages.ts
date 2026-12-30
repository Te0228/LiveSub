/// <reference lib="es2022.intl" />
// Prefer punctuation, then a word boundary. Preserve digits and their units.
const wordBreaker = new Intl.Segmenter('zh', { granularity: 'word' })
export function pages(text: string): string[] {
  const parts = Array.from(wordBreaker.segment(text), (item) => item.segment)
  const lines: string[] = []
  const size = (word: string) =>
    Array.from(word).reduce((n, c) => n + (/^[\u0000-\u007f]$/.test(c) ? 0.56 : 1), 0)
  const punctuation = /^[，。！？、：；,.!?;:）”」%]$/
  let start = 0
  while (start < parts.length) {
    let length = 0,
      end = start,
      pause = 0
    while (end < parts.length) {
      const next = parts[end]
      if (length + size(next) > 16 && end > start && !punctuation.test(next)) break
      length += size(next)
      end++
      if (length >= 5 && punctuation.test(next)) pause = end
    }
    if (end < parts.length && pause > start) end = pause
    if (
      end < parts.length &&
      end > start + 1 &&
      /\d$/.test(parts[end - 1]) &&
      /^[年月日点万亿元]/.test(parts[end])
    )
      end--
    const line = parts.slice(start, end).join('').trim()
    if (line) lines.push(line)
    start = end
  }
  return lines
}
