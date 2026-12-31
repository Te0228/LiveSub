import { linkSync } from 'node:fs'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, extname, join } from 'node:path'

type Format = 'srt' | 'vtt'
type Cue = { start: number; end: number; newline: string }

interface SubtitleFile {
  format: Format
  parts: string[]
  cues: Cue[]
}

const srtTime = '\\d{2,}:[0-5]\\d:[0-5]\\d[,.]\\d{3}'
const vttTime = '(?:\\d{2,}:)?[0-5]\\d:[0-5]\\d\\.\\d{3}'
const timing = (time: string) => new RegExp(`^${time}[ \\t]+-->[ \\t]+${time}(?:[ \\t].*)?$`)
const timestamp = { srt: timing(srtTime), vtt: timing(vttTime) }
const inlineMarkup = /<[^<>\r\n]+>|\{\\[^{}\r\n]+\}|&(?:[a-z]+|#(?:\d+|x[0-9a-f]+));/gi

export function parseSubtitle(text: string, format: Format): SubtitleFile {
  if (text.includes('\0')) throw new Error('字幕文件含有无效字符，请选择 UTF-8 字幕。')
  const parts = text.split(/(\r\n|\n|\r)/)
  const line = (index: number) => (index === 0 ? parts[index]?.replace(/^\ufeff/, '') : parts[index]) ?? ''
  const cues: Cue[] = []
  let index = 0
  if (format === 'vtt') {
    if (!/^WEBVTT(?:[ \t][^\r\n]*)?$/.test(line(0)) || line(0).includes('-->')) {
      throw new Error('WebVTT 文件缺少有效的 WEBVTT 标头。')
    }
    index = 2
    while (index < parts.length && line(index).trim()) {
      if (line(index).includes('-->')) throw new Error('WebVTT 标头和首个字幕条目之间需要空行。')
      index += 2
    }
  }

  while (index < parts.length) {
    const first = index
    while (index < parts.length && line(index).trim()) index += 2
    if (first === index) {
      index += 2
      continue
    }
    const marker = line(first).trim()
    const metadata = format === 'vtt' && /^(?:NOTE(?:[ \t]|$)|STYLE$|REGION$)/.test(marker)
    const timeIndex = timestamp[format].test(marker) ? first : first + 2
    // A missing separator must never send the next cue's timing to the model.
    for (let row = metadata ? first : timeIndex + 2; row < index; row += 2) {
      if (format === 'vtt' ? line(row).includes('-->') : timestamp.srt.test(line(row).trim())) {
        throw new Error(`第 ${row / 2 + 1} 行发现额外的时间戳，请用空行分隔字幕条目。`)
      }
    }
    if (metadata) continue
    if (
      timeIndex >= index ||
      !timestamp[format].test(line(timeIndex).trim()) ||
      (timeIndex !== first && (format === 'srt' ? !/^\d+$/.test(marker) : marker.includes('-->')))
    ) {
      throw new Error(`第 ${first / 2 + 1} 行的字幕条目或时间戳格式无效。`)
    }
    cues.push({ start: timeIndex + 2, end: index - 1, newline: parts[timeIndex + 1] ?? '\n' })
  }
  if (!cues.length) throw new Error('字幕文件没有可识别的条目。')
  return { format, parts, cues }
}

export async function readSubtitle(path: string, signal: AbortSignal) {
  const suffix = extname(path).toLowerCase()
  if (suffix !== '.srt' && suffix !== '.vtt') throw new Error('请选择 SRT 或 WebVTT 字幕文件。')
  signal.throwIfAborted()
  if (!(await stat(path)).isFile()) throw new Error('请选择普通字幕文件。')
  const input = await readFile(path, { signal })
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(input)
  } catch {
    throw new Error('字幕文件不是有效的 UTF-8，请转换编码后再试。')
  }
  signal.throwIfAborted()
  return parseSubtitle(text, suffix === '.srt' ? 'srt' : 'vtt')
}

function checkedTranslation(source: string, result: string, newline: string): string {
  const rows = result.trim().split(/\r\n|\n|\r/)
  const tags = source.match(inlineMarkup) ?? []
  const resultTags = result.match(inlineMarkup) ?? []
  const visible = result.replace(inlineMarkup, '')
  if (
    rows.some((row) => !row.trim()) ||
    result.includes('-->') ||
    /[\0\ufeff<>]|```/.test(visible) ||
    !/\p{Script=Han}/u.test(visible) ||
    /[ぁ-ゟァ-ヺヿㇰ-ㇿｦ-ﾟ]/.test(visible) ||
    result.trim() === source.trim() ||
    tags.length !== resultTags.length ||
    tags.some((tag, index) => tag !== resultTags[index])
  ) return ''
  return rows.join(newline)
}

export async function translateSubtitle(
  file: SubtitleFile,
  translate: (input: string, signal: AbortSignal) => Promise<string>,
  signal: AbortSignal,
  progress: (done: number, total: number) => void
) {
  const output = file.parts.slice()
  const total = file.cues.length
  let untranslated = 0
  signal.throwIfAborted()
  progress(0, total)
  for (const [index, cue] of file.cues.entries()) {
    signal.throwIfAborted()
    const source = file.parts.slice(cue.start, cue.end).join('')
    let translated = ''
    if (source.replace(inlineMarkup, '').trim()) {
      try {
        const result = await translate(source, signal)
        signal.throwIfAborted()
        translated = checkedTranslation(source, result, cue.newline)
      } catch {
        signal.throwIfAborted()
      }
    }
    if (translated) {
      output[cue.start] = translated
      output.fill('', cue.start + 1, cue.end)
    } else untranslated++
    progress(index + 1, total)
  }
  signal.throwIfAborted()
  return { text: output.join(''), total, untranslated }
}

export async function saveSubtitle(path: string, text: string, signal: AbortSignal) {
  signal.throwIfAborted()
  // Stage beside the destination so hard-linking publishes the complete file
  // atomically and fails for existing paths, including symlinks and the input.
  const temporary = await mkdtemp(join(dirname(path), '.livesub-'))
  try {
    const contents = join(temporary, 'subtitle')
    await writeFile(contents, text, { mode: 0o600, flag: 'wx', signal })
    signal.throwIfAborted()
    linkSync(contents, path)
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
}
