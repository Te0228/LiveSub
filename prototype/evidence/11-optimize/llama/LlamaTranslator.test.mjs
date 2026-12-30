import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'

const root = new URL('../../../../', import.meta.url)
const require = createRequire(import.meta.url)
const resolution = process.env.LLAMA_TEST_DEPS ?? fileURLToPath(root)
const ts = require(require.resolve('typescript', { paths: [resolution] }))
const source = new URL('src/main/translation/LlamaTranslator.ts', root)
const tsconfig = new URL('tsconfig.node.json', root)
const config = ts.readConfigFile(fileURLToPath(tsconfig), ts.sys.readFile)
const compiler = ts.convertCompilerOptionsFromJson(config.config.compilerOptions, fileURLToPath(root))
assert.equal(config.error, undefined)
assert.deepEqual(compiler.errors, [])
const compiled = ts.transpileModule(readFileSync(source, 'utf8'), {
  fileName: fileURLToPath(source),
  compilerOptions: compiler.options,
  reportDiagnostics: true
})
assert.deepEqual(compiled.diagnostics, [])
const moduleUrl = `data:text/javascript;base64,${Buffer.from(compiled.outputText).toString('base64')}`
const { LlamaTranslator } = await import(moduleUrl)

const event = (data, newline = '\n') => `data: ${JSON.stringify(data)}${newline}${newline}`
const chunk = (delta, finish_reason = null, newline = '\n') =>
  event({ choices: [{ delta, finish_reason }] }, newline)
const terminal = chunk({}, 'stop') + 'data: [DONE]\n\n'

async function mock(t, respond) {
  const server = createServer(async (request, response) => {
    try {
      const payload = []
      for await (const buffer of request) payload.push(buffer)
      await respond(response, JSON.parse(Buffer.concat(payload)), request)
    } catch (error) {
      response.destroy(error)
    }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    const closed = new Promise(resolve => server.close(resolve))
    server.closeAllConnections()
    await closed
  })
  return `http://127.0.0.1:${server.address().port}`
}

function startSse(response) {
  response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' })
  response.flushHeaders()
}

test('streams split SSE frames and multibyte text with the replay request defaults', async t => {
  let requestEvidence
  const url = await mock(t, async (response, payload, request) => {
    requestEvidence = { payload, path: request.url, method: request.method }
    startSse(response)
    const prefix = Buffer.from(': keepalive\r\n\r\n' + chunk({ role: 'assistant' }, null, '\r\n'))
    const first = Buffer.from(chunk({ content: ' 你好', reasoning_content: '' }, null, '\r\n'))
    const utf8Split = first.indexOf(Buffer.from('你')) + 1
    const endingSplit = first.length - 1

    response.write(Buffer.concat([prefix, first.subarray(0, utf8Split)]))
    await delay(8)
    response.write(first.subarray(utf8Split, endingSplit))
    await delay(8)
    response.write(first.subarray(endingSplit))
    await delay(8)
    // The fields of one SSE event can be split across multiple data lines.
    response.end('data: {"choices":[\ndata: {"delta":{"content":"，世界。 "}}]}\n\n' + terminal)
  })

  const partials = []
  const result = await new LlamaTranslator(url + '/v1/').translate('Hello, world.', value => partials.push(value))
  assert.equal(result, '你好，世界。')
  assert.deepEqual(partials, [' 你好', ' 你好，世界。 '])
  assert.deepEqual(requestEvidence, {
    path: '/v1/chat/completions',
    method: 'POST',
    payload: {
      messages: [
        {
          role: 'system',
          content: '你负责把英文实时字幕译成简体中文。只输出简洁忠实的中文译文。保留否定、时态、修正和专名，数字用阿拉伯数字，百分比用%。原文没说的信息不可补充，遇到半句不要续写。'
        },
        { role: 'user', content: '请翻译成中文：Hello, world.' }
      ],
      stream: true,
      max_tokens: 96,
      temperature: 0.1,
      repeat_penalty: 1,
      seed: 42,
      cache_prompt: true,
      chat_template_kwargs: { enable_thinking: false }
    }
  })
})

test('accepts a clean EOF after stop and applies system and output limits', async t => {
  let received
  const url = await mock(t, (response, payload) => {
    received = payload
    startSse(response)
    response.end(chunk({ content: '译文' }, 'stop', '\r'))
  })
  const translator = new LlamaTranslator(url.replace('127.0.0.1', 'localhost'), {
    system: '自定义提示',
    maxTokens: 21
  })
  assert.equal(await translator.translate('Translation'), '译文')
  assert.equal(received.messages[0].content, '自定义提示')
  assert.equal(received.max_tokens, 21)
})

test('rejects remote, non-HTTP, and malformed endpoints before posting', () => {
  for (const url of [
    'https://127.0.0.1:8080', 'http://192.168.1.10:8080', 'http://127.evil.example',
    'http://localhost.example', 'http://0.0.0.0', 'http://[::]',
    'http://user:pass@127.0.0.1', 'http://127.0.0.1/other',
    'http://127.0.0.1?target=elsewhere', 'http://127.0.0.1#url'
  ]) {
    assert.throws(() => new LlamaTranslator(url), /HTTP loopback/, url)
  }
  assert.doesNotThrow(() => new LlamaTranslator('http://[::1]:8080/v1'))
  assert.doesNotThrow(() => new LlamaTranslator('http://127.0.0.2:8080'))
})

test('does not follow a redirect, even to a local target', async t => {
  let requestCount = 0
  const url = await mock(t, (response, _payload, request) => {
    requestCount++
    if (request.url === '/v1/chat/completions') {
      response.writeHead(307, { Location: '/redirected' }).end()
    } else {
      startSse(response)
      response.end(chunk({ content: '应未请求' }) + terminal)
    }
  })
  await assert.rejects(new LlamaTranslator(url).translate('Hello'), TypeError)
  assert.equal(requestCount, 1)
})

test('rejects HTTP errors and non-SSE responses', async t => {
  const url = await mock(t, (response, payload) => {
    if (payload.messages[1].content.endsWith('error')) {
      response.writeHead(503).end('unavailable')
    } else {
      response.writeHead(200, { 'Content-Type': 'application/json' }).end('{}')
    }
  })
  const translator = new LlamaTranslator(url)
  await assert.rejects(translator.translate('error'), /HTTP 503/)
  await assert.rejects(translator.translate('wrong format'), /must be an event stream/)
})

test('rejects failed or incomplete SSE responses and withholds thinking contents', async t => {
  const content = chunk({ content: '部分译文' })
  const cases = {
    length: [content + chunk({}, 'length') + 'data: [DONE]\n\n', /finish_reason "length"/],
    filter: [chunk({}, 'content_filter'), /finish_reason "content_filter"/],
    missingStop: [content + 'data: [DONE]\n\n', /without finish_reason stop/],
    prematureEof: [content, /without finish_reason stop/],
    empty: [chunk({ content: '  ' }) + terminal, /empty translation/],
    error: [content + event({ error: { message: 'failure' } }), /sent an error event/],
    namedError: [content + 'event: error\ndata: broken\n\n', /sent an error event/],
    malformed: ['data: {\n\n', SyntaxError],
    malformedChoice: [event({ choices: [{}] }), /invalid delta/],
    invalidContent: [chunk({ content: ['unexpected'] }) + terminal, /invalid content/],
    incompleteFrame: [content + chunk({}, 'stop') + 'data: [D', /inside an event/],
    postStopContent: [content + chunk({}, 'stop') + content, /unexpected choice/],
    afterStopError: [content + chunk({}, 'stop') + event({ error: 'failure' }), /sent an error event/],
    thinkingField: [chunk({ content: '词', reasoning_content: '私有内容' }) + terminal, /thinking content/],
    thinkingMarkup: [chunk({ content: '前缀<TH' }) + chunk({ content: 'INK>私有内容' }) + terminal, /thinking content/],
    invalidUtf8: [Buffer.concat([Buffer.from('data: '), Buffer.from([0xff]), Buffer.from('\n\n')]), /encoded data/]
  }
  const url = await mock(t, (response, payload) => {
    startSse(response)
    const key = payload.messages[1].content.split('：')[1]
    response.end(cases[key][0])
  })
  const translator = new LlamaTranslator(url)
  for (const [scenario, [, expected]] of Object.entries(cases)) {
    const partials = []
    await assert.rejects(translator.translate(scenario, text => partials.push(text)), expected, scenario)
    if (scenario === 'thinkingField') assert.deepEqual(partials, [])
    if (scenario === 'thinkingMarkup') assert.deepEqual(partials, ['前缀'])
  }
})

test('rejects a connection that breaks after streaming partial content', async t => {
  let responseToBreak
  const url = await mock(t, response => {
    responseToBreak = response
    startSse(response)
    response.write(chunk({ content: '部分' }))
  })
  const result = new LlamaTranslator(url).translate('Partial', () => responseToBreak.destroy())
  await assert.rejects(result, TypeError)
})

test('times out a stalled body and handles a signal already aborted', async t => {
  let requestCount = 0
  const url = await mock(t, response => {
    requestCount++
    startSse(response)
  })
  const translator = new LlamaTranslator(url, { timeoutMs: 150 })
  await assert.rejects(translator.translate('Already canceled', undefined, AbortSignal.abort()), {
    name: 'AbortError'
  })
  assert.equal(requestCount, 0)
  await assert.rejects(translator.translate('Stall'), { name: 'TimeoutError' })
  assert.equal(requestCount, 1)
})

test('cancels one request without interrupting a concurrent request on the same instance', async t => {
  const url = await mock(t, (response, payload) => {
    startSse(response)
    if (payload.messages[1].content.endsWith('first')) {
      response.write(chunk({ content: '部分' }))
    } else {
      response.end(chunk({ content: '第二条' }) + terminal)
    }
  })
  const translator = new LlamaTranslator(url, { timeoutMs: 500 })
  const controller = new AbortController()
  let partialReceived
  const firstStarted = new Promise(resolve => { partialReceived = resolve })
  const first = assert.rejects(translator.translate('first', partialReceived, controller.signal), {
    name: 'AbortError'
  })
  assert.equal(await firstStarted, '部分')
  const second = translator.translate('second')
  controller.abort()
  assert.equal(await second, '第二条')
  await first
})

test('unpublished looping output gets one retry with a repetition penalty', async t => {
  const penalties = []
  const url = await mock(t, (response, payload) => {
    penalties.push(payload.repeat_penalty)
    startSse(response)
    response.end(chunk({content: penalties.length === 1 ? '请译为：'.repeat(4) : '会议结束。'}) + terminal)
  })
  const result = await new LlamaTranslator(url).translate('The meeting is over.')
  assert.equal(result, '会议结束。')
  assert.deepEqual(penalties, [1, 1.18])
})

test('second loop fails closed and a published stream is never replayed', async t => {
  let calls = 0
  const url = await mock(t, response => {
    calls++
    startSse(response)
    response.end(chunk({content: '90 分 '.repeat(5)}) + terminal)
  })
  const tr = new LlamaTranslator(url)
  await assert.rejects(tr.translate('A'), /repeated/)
  assert.equal(calls, 2)
  await assert.rejects(tr.translate('A', () => {}), /repeated/)
  assert.equal(calls, 3)
})
