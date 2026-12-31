// File format and filesystem tests. No engine, Electron app, or network access.
const test = require('node:test')
const assert = require('node:assert/strict')
const { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } = require('node:fs/promises')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { setImmediate: tick } = require('node:timers/promises')
const ts = require('typescript')

const api = {}
const code = ts.transpileModule(readFileSync(join(__dirname, '../src/main/SubtitleFile.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText
new Function('require', 'exports', code)(require, api)
const { parseSubtitle, readSubtitle, translateSubtitle, saveSubtitle } = api
const srtTime = '00:00:01,250 --> 00:00:03,750'
const vttTime = '00:01.250 --> 00:03.750'
const signal = new AbortController().signal
const ignore = () => {}

async function temporaryDirectory(t) {
  const dir = await mkdtemp(join(tmpdir(), 'livesub-subtitle-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

test('UTF-8 SRT keeps BOM, timing, identifiers, spacing and newline style; requests are serial', async (t) => {
  const path = join(await temporaryDirectory(t), '日本語.SRT')
  const first = '{\\an8}<i>あのね</i>\r\n朝だよ ☀️'
  const second = 'Good morning!'
  const source = [
    '\ufeff007', srtTime + ' X1:10 X2:20', first, '  ', '',
    '100:00:04.000 --> 100:00:05.000', second
  ].join('\r\n')
  await writeFile(path, source)
  const file = await readSubtitle(path, signal)
  assert.equal(file.format, 'srt')
  const calls = []
  const statuses = []
  let concurrent = 0
  let peak = 0
  const result = await translateSubtitle(
    file,
    async (text, request) => {
      calls.push([text, request])
      peak = Math.max(peak, ++concurrent)
      await tick()
      concurrent--
      return text === first ? '{\\an8}<i>听我说</i>\n天亮了 ☀️' : '早上好！'
    },
    signal,
    (...status) => statuses.push(status)
  )
  assert.equal(peak, 1)
  assert.deepEqual(calls, [[first, signal], [second, signal]])
  assert.deepEqual(statuses, [[0, 2], [1, 2], [2, 2]])
  assert.deepEqual(result, {
    text: source.replace(first, '{\\an8}<i>听我说</i>\r\n天亮了 ☀️').replace(second, '早上好！'),
    total: 2,
    untranslated: 0
  })
  assert.equal(file.parts.join(''), source)
  assert.equal(await readFile(path, 'utf8'), source)
})

test('WebVTT preserves header, NOTE, STYLE, REGION, settings, cue IDs, inline tags and entities', async () => {
  const first = '<v A><i>Left &amp; right</i> <00:01.500>up 👋</v>'
  const translated = '<v A><i>左 &amp; 右</i> <00:01.500>上 👋</v>'
  const source = [
    '\ufeffWEBVTT captions', 'X-TIMESTAMP-MAP=MPEGTS:900000,LOCAL:00:00:00.000', '',
    'NOTE keep this', 'A comment', '',
    'STYLE', '::cue { color: lime; }', '',
    'REGION', 'id:box', 'width:40%', '',
    'hello / 1', vttTime + ' line:20% align:start region:box', first, '',
    'NOTE', 'Other comment', '',
    '00:00:04.000 --> 00:00:05.000', 'Good day', '', ''
  ].join('\n')
  const inputs = []
  const result = await translateSubtitle(parseSubtitle(source, 'vtt'), async (text) => {
    inputs.push(text)
    return text === first ? translated : '日安'
  }, signal, ignore)
  assert.deepEqual(inputs, [first, 'Good day'])
  assert.equal(result.text, source.replace(first, translated).replace('Good day', '日安'))
  assert.equal(result.untranslated, 0)
  assert.equal(parseSubtitle(result.text, 'vtt').cues.length, 2)
})

test('a failed or structurally unsafe translation leaves only that cue unchanged', async () => {
  const rejected = [
    new Error('request timeout'), '', '  ', 'Untranslated', '日本語です', '中国語ｶﾅ',
    '你好\n \n危険', '你好\n' + srtTime, '你好\0', '<b>你好</b>', '中文\n```', '文本<'
  ]
  const blocks = rejected.map((_, i) => `${i + 1}\r${srtTime}\rLine ${i}\rcontinued`)
  const source = [...blocks, srtTime + '\r<i>Test</i>', srtTime + '\rA &amp; B',
    srtTime + '\r<font color="red"></font>', srtTime, srtTime + '\rLast'].join('\r\r')
  const replies = [...rejected, '缺失标签', '缺失实体', '结束']
  const result = await translateSubtitle(parseSubtitle(source, 'srt'), async () => {
    const response = replies.shift()
    if (response instanceof Error) throw response
    return response
  }, signal, ignore)
  assert.deepEqual(replies, [])
  assert.equal(result.text, source.replace('Last', '结束'))
  assert.equal(result.total, blocks.length + 5)
  assert.equal(result.untranslated, result.total - 1)
})

test('malformed headers, timestamps, missing cue separators and invalid encodings fail early', async (t) => {
  for (const [format, text] of [
    ['srt', ''], ['srt', 'not a cue'], ['srt', 'abc\n' + srtTime + '\nText'],
    ['srt', '00:00:60,000 --> 00:00:61,000\nText'],
    ['srt', srtTime + '\nline\n2\n' + srtTime + '\nmore'],
    ['srt', srtTime + '\nline\0'], ['vtt', vttTime + '\nText'],
    ['vtt', 'WEBVTT\n' + vttTime + '\nText'],
    ['vtt', 'WEBVTT\n\nNOTE only comments'],
    ['vtt', 'WEBVTT\n\n' + vttTime + '\nText\n' + vttTime + '\nMore'],
    ['vtt', 'WEBVTT\n\nNOTE\n' + vttTime + '\nText\n\n' + vttTime + '\nMore']
  ]) {
    assert.throws(() => parseSubtitle(text, format), /字幕|时间戳|WEBVTT|空行/)
  }
  const dir = await temporaryDirectory(t)
  const invalid = join(dir, 'invalid.srt')
  await writeFile(invalid, Buffer.concat([Buffer.from(srtTime + '\n'), Buffer.of(0xff)]))
  await assert.rejects(readSubtitle(invalid, signal), /UTF-8/)
  await assert.rejects(readSubtitle(join(dir, 'clip.ass'), signal), /SRT/)
  const folder = join(dir, 'folder.vtt')
  await mkdir(folder)
  await assert.rejects(readSubtitle(folder, signal), /普通字幕文件/)
})

test('cancellation stops a pending cue and never publishes the next cue, a partial result or a staged file', async (t) => {
  const abort = new AbortController()
  const file = parseSubtitle(`${srtTime}\nFirst\n\n${srtTime}\nLast`, 'srt')
  const statuses = []
  const inputs = []
  await assert.rejects(translateSubtitle(file, async (text) => {
    inputs.push(text)
    abort.abort()
    return '迟到的译文'
  }, abort.signal, (...status) => statuses.push(status)), { name: 'AbortError' })
  assert.deepEqual(inputs, ['First'])
  assert.deepEqual(statuses, [[0, 2]])
  const dir = await temporaryDirectory(t)
  const target = join(dir, 'cancel.srt')
  await assert.rejects(readSubtitle(target, abort.signal), { name: 'AbortError' })
  await assert.rejects(saveSubtitle(target, 'text', abort.signal), { name: 'AbortError' })
  const during = new AbortController()
  const saving = saveSubtitle(target, 'text', during.signal)
  during.abort()
  await assert.rejects(saving, { name: 'AbortError' })
  assert.deepEqual(await readdir(dir), [])
})

test('exclusive save rejects existing files and symlinks and leaves exactly one concurrent writer', async (t) => {
  const dir = await temporaryDirectory(t)
  const input = join(dir, 'in.srt')
  const output = join(dir, 'out.srt')
  const alias = join(dir, 'alias.srt')
  await writeFile(input, 'source')
  await symlink(input, alias)
  for (const path of [input, alias]) {
    await assert.rejects(saveSubtitle(path, 'overwrite', signal), { code: 'EEXIST' })
  }
  assert.equal(await readFile(input, 'utf8'), 'source')
  const candidates = ['\ufeff第一\n', '第二\n']
  const writes = await Promise.allSettled(candidates.map((text) => saveSubtitle(output, text, signal)))
  assert.equal(writes.filter((r) => r.status === 'fulfilled').length, 1)
  assert.equal(writes.find((r) => r.status === 'rejected').reason.code, 'EEXIST')
  assert.equal(await readFile(output, 'utf8'), candidates[writes.findIndex((r) => r.status === 'fulfilled')])
  assert.deepEqual((await readdir(dir)).sort(), ['alias.srt', 'in.srt', 'out.srt'])
})
