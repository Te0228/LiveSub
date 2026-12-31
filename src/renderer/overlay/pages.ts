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

// Preserve punctuation touching numbers (e.g. thousands and decimal separators).
const captionPauses = new RegExp(String.raw`(?<!\p{N})[，。](?!\p{N})|[！？、；!?;]`, 'gu')
function comparableCaption(text: string): string {
  return text.replace(/\s+/g, '').replace(captionPauses, '')
}

// Keep the page boundaries of the contiguous text actually rendered. A draft
// can change an earlier page without ever rendering that change.
export function displayedCaptionPrefix(previous: string[], before: string[], text: string): string[] {
  const rendered = [...before, text]
  return correctedCaptionPage(before.length, rendered, previous) < before.length
    ? previous
    : rendered
}

export function correctedCaptionPage(page: number, finalPages: string[], displayed: string[]): number {
  const last = Math.min(page, finalPages.length - 1)
  if (last <= 0) return 0
  const seen = displayed.map(comparableCaption)
  const next = finalPages.map(comparableCaption)
  const oldText = seen.join('')
  const newText = next.join('')
  let common = 0
  while (common < oldText.length && oldText[common] === newText[common]) common++

  let oldEnd = 0, newEnd = 0
  for (let i = 0; i < last; i++) {
    oldEnd += seen[i]?.length ?? 0
    newEnd += next[i].length
    // A shortened page can still be a prefix of its old text (300 → 30).
    // Reflow alone needs no rewind if the following text still matches.
    if (newEnd > common || (newEnd === common && oldEnd > common)) return i
  }
  return last
}

// A following segment preempts every remaining page. If a short ending would
// be orphaned, keep a completed sentence together in two balanced lines.
// For a draft only do this after a dangling function word or before negation.
export function joinedEnding(text: string, lines: string[], final: boolean): number {
  if (lines.length !== 2 || text.length > 20 || lines[1].length > 5 ||
      !/^[一-鿿，、]+[。！？]$/.test(text) || /[，、]$/.test(lines[0])) return 0
  if (!final && !/[在将正要会能应没不把被向从到的]$/.test(lines[0]) &&
      !/^(?:不|没|未|禁止|无法)/.test(lines[1])) return 0

  let cut = 0
  let best = Infinity
  for (const item of Array.from(wordBreaker.segment(text))) {
    const i = item.index
    if (i < 6 || text.length - i < 6 || Math.max(i, text.length - i) > 13) continue
    if (/^[，、。！？]/.test(item.segment) || /[从把被向与和]$/.test(text.slice(0, i))) continue
    // Favor punctuation and natural starts of prepositional phrases.
    const bonus = /[，、]/.test(text[i - 1]) ? 5 : /[从把被向]/.test(text[i]) ? 3 : 0
    const cost = Math.abs(text.length / 2 - i) - bonus
    if (cost < best) {
      cut = i
      best = cost
    }
  }
  return cut
}
