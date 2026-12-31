const test = require('node:test')
const assert = require('node:assert/strict')
const { setImmediate: tick } = require('node:timers/promises')
const { load } = require('../prototype/evidence/13-ready/load.cjs')
const { japaneseDraft, lostNegation } = load('pipeline/Japanese')
const { JapaneseRecognizer } = load('asr/JapaneseRecognizer')
const { CaptionPipeline } = load('pipeline/CaptionPipeline')

test('use agreed Japanese word boundaries without needing spaces', () => {
  assert.equal(japaneseDraft('植物は光', '植物は光合成に'), '植物は')
  assert.equal(japaneseDraft('東京では', '東京ではありません'), '東京')
  assert.equal(japaneseDraft('砂漠の', '砂漠の砂'), '砂漠')
  assert.equal(japaneseDraft('インターネット', 'インターネットで'), 'インターネット')
  assert.equal(japaneseDraft('アメリカ', 'アメリカン'), '')
  assert.equal(japaneseDraft('これは3', 'こちらは30'), '')
  assert.equal(japaneseDraft('去年は30', '去年は300人'), '去年は')
  assert.equal(japaneseDraft('これは必ずしも必要あり', 'これは必ずしも必要ありません'), '')
  assert.equal(japaneseDraft('道具は必ずしも必要あり', '道具は必ずしも必要ありません'), '道具は')
  assert.equal(japaneseDraft('来週の会議は', '来年の会議は'), '')
  assert.equal(japaneseDraft('こんにちは', 'こんにちは'), '')
  assert.equal(
    japaneseDraft('必ずしも必要ありません', '必ずしも必要ありません'),
    '必ずしも必要ありません'
  )
})

test('screen explicit negative omissions without blocking conventional apologies', () => {
  assert.ok(lostNegation('お別れではありません', '再见。'))
  assert.ok(lostNegation('今日は休みではありません', '今天是休息日。'))
  assert.ok(!lostNegation('明日は雨が降りません', '明天不下雨。'))
  assert.ok(!lostNegation('申し訳ありません', '抱歉。'))
  assert.ok(!lostNegation('彼は行くかもしれません', '他可能会去。'))
})

test('distinguish polite obligation from omitted negation in other clauses', () => {
  assert.ok(!lostNegation('資料を確認しなければなりません。', '必须确认资料。'))
  assert.ok(!lostNegation('今すぐ帰らなくてはいけません', '务必马上回家。'))
  assert.ok(!lostNegation('予約しなければなりません', '需要预约。'))
  assert.ok(!lostNegation('予約しなければなりません', '不得不预约。'))
  assert.ok(!lostNegation('身分証を提示しなければなりません', '出示身份证件方可进入。'))
  assert.ok(lostNegation('予約しなければなりませんが、料金はかかりません', '不得不预约，还要收费。'))
  assert.ok(lostNegation('予約しなければなりません', '不用预约。'))
  assert.ok(lostNegation('予約しなければなりません', '不需要预约。'))
  assert.ok(lostNegation('予約しなければなりません', '可以预约。'))
  assert.ok(lostNegation('予約しなければなりませんが、料金はかかりません', '必须预约，还要收费。'))
  assert.ok(!lostNegation('予約しなければなりませんが、料金はかかりません', '必须预约，不收费。'))
  assert.ok(lostNegation('行ってはいけません', '必须去。'))
  assert.ok(lostNegation('すみません、明日は開きません', '抱歉，明天开门。'))
  assert.ok(lostNegation('ここは宿泊施設ではないかもしれません', '这里可能是住宿设施。'))
})

test('publish a translated obligation with no extra request at finalization', async () => {
  const { calls, final, events } = fake()
  final('早めに到着して席を確保しなければなりません。')
  calls[0].resolve('必须早点到达，确保有座位。')
  await tick()
  assert.equal(calls.length, 1)
  assert.equal(events.at(-1).translated, '必须早点到达，确保有座位。')
  assert.ok(events.at(-1).isFinal)
})

function fake() {
  const calls = [],
    events = []
  const p = new CaptionPipeline({
    sourceLanguage: 'ja',
    llamaUrl: 'http://127.0.0.1',
    translator: {
      translate: (text, cb, signal) =>
        new Promise((resolve) => calls.push({ text, resolve, signal }))
    }
  })
  p.on('caption', (e) => events.push(e))
  const partial = (text) => p.japanese.emit('partial', text)
  const final = (text) => p.japanese.emit('final', text)
  return { p, partial, final, calls, events }
}

test('a kanji-first Japanese final goes to translation, even without kana', async () => {
  const { calls, final, events } = fake()
  final('東京駅')
  assert.equal(calls[0].text, '東京駅')
  calls[0].resolve('东京站。')
  await tick()
  assert.equal(events.at(-1).translated, '东京站。')
  assert.ok(events.at(-1).isFinal)
})

test('a growing no-space source keeps a valid partial and never revives an obsolete one', async () => {
  const { partial, final, calls, events } = fake()
  partial('来週の会議は')
  partial('来週の会議は東京')
  assert.equal(calls[0].text, '来週の会議は')
  calls[0].resolve('下周的会议')
  await tick()
  assert.equal(events.at(-1).translated, '下周的会议')
  partial('来週の会議は東京で開催します')
  partial('来週の会議は東京で開催します')
  final('来週の会議は東京で開催しません')
  assert.ok(calls[1].signal.aborted)
  calls[1].resolve('会议将在东京举行。')
  await tick()
  calls[2].resolve('会议不会在东京举行。')
  await tick()
  assert.equal(events.at(-1).translated, '会议不会在东京举行。')
  assert.ok(!events.some((e) => e.translated === '会议将在东京举行。'))
})

test('a lost negative or untranslated kana falls back to original without inventing a translation', async () => {
  for (const text of ['再见。', 'もうお別れではありません']) {
    const { final, calls, events } = fake()
    final('お別れではありません')
    calls[0].resolve(text)
    await tick()
    assert.ok(events.at(-1).isFinal)
    assert.equal(events.at(-1).translated, '')
    assert.equal(events.at(-1).original, 'お別れではありません')
  }
})

test('reset invalidates stale Japanese translations and removes pending audio', async () => {
  const { p, calls, events, final } = fake()
  final('明日は晴れです')
  p.reset()
  assert.ok(calls[0].signal.aborted)
  calls[0].resolve('明天晴。')
  await tick()
  assert.ok(events.at(-1).reset)
  assert.ok(!events.some((e) => e.translated))
})

function recognizer() {
  const r = new JapaneseRecognizer()
  const jobs = [],
    events = []
  r.decoder = {
    createStream: () => ({
      acceptWaveform({ samples }) {
        this.samples = samples
      }
    }),
    decodeAsync: (stream) =>
      new Promise((resolve, reject) => jobs.push({ stream, resolve, reject }))
  }
  for (const name of ['partial', 'final', 'recognition-error'])
    r.on(name, (text) => events.push([name, text]))
  const feed = (frames, volume) => {
    for (let i = 0; i < frames; ++i) r.feedAudio(new Float32Array(320).fill(volume))
  }
  return { r, jobs, events, feed }
}

test('silence alone never starts decoding, final supersedes queued previews', async () => {
  const { jobs, events, feed } = recognizer()
  feed(100, 0)
  assert.equal(jobs.length, 0)
  feed(70, 0.1)
  feed(19, 0)
  assert.equal(jobs.length, 1)
  jobs[0].resolve({ text: '古い' })
  await tick()
  assert.equal(jobs.length, 2)
  assert.equal(events.length, 0)
  jobs[1].resolve({ text: 'こんにちは', event: '<|Speech|>' })
  await tick()
  assert.deepEqual(events, [['final', 'こんにちは']])
})

test('an exact long-window boundary neither drops nor duplicates samples in final decodes', async () => {
  const { jobs, feed, events } = recognizer()
  feed(540, 0.1)
  feed(20, 0)
  for (let i = 0; i < 3; i++) {
    jobs[i].resolve({ text: '東京' })
    await tick()
  }
  assert.deepEqual(
    events.map((e) => e[0]),
    ['final', 'final']
  )
  const chunks = jobs.slice(1).map((j) => j.stream.samples.filter((x) => x > 0).length)
  assert.equal(
    chunks.reduce((a, b) => a + b),
    540 * 320
  )
})

test('ignore an in-flight decode after stop, report active errors once', async () => {
  for (const stop of [true, false]) {
    const { r, jobs, events, feed } = recognizer()
    feed(40, 0.1)
    if (stop) r.stop()
    jobs[0].reject(new Error('decode'))
    await tick()
    assert.deepEqual(
      events.map((e) => e[0]),
      stop ? [] : ['recognition-error']
    )
  }
})

test('retry a rejected final once and discard a retry that completes after a reset', async () => {
  for (const reset of [false, true]) {
    const { p, final, calls, events } = fake()
    let finish
    p.japaneseRetry = {
      translate: () =>
        new Promise((resolve) => {
          finish = resolve
        })
    }
    final('今日は休みではありません')
    calls[0].resolve('今天是休息日。')
    await tick()
    assert.equal(typeof finish, 'function')
    if (reset) p.reset()
    finish('今天不是休息日。')
    await tick()
    assert.equal(events.at(-1).translated, reset ? '' : '今天不是休息日。')
    assert.ok(!events.some((e) => e.translated === '今天是休息日。'))
  }
})

test('the model can mark a non-speech window as music without sending lyrics to translation', async () => {
  const { jobs, events, feed } = recognizer()
  feed(18, 0.1)
  feed(20, 0)
  jobs[0].resolve({ text: '誤認識', event: '<|BGM|>' })
  await tick()
  assert.equal(events.length, 0)
  assert.equal(jobs[1].stream.samples.length, (8 + 18 + 19) * 320)
  jobs[1].resolve({ text: '誤認識', event: '<|BGM|>' })
  await tick()
  assert.deepEqual(events, [['final', '']])
})

test('short draft units and predicates must be grounded in the Japanese reading', () => {
  const { expandedJapaneseDraft } = load('pipeline/Japanese')
  assert.ok(expandedJapaneseDraft('毎月300から', '每月300美元起'))
  assert.ok(expandedJapaneseDraft('参加者の25', '参与者的25%'))
  assert.ok(expandedJapaneseDraft('来週の会議は', '下周的会议不再举行'))
  assert.ok(!expandedJapaneseDraft('毎月300ドルから', '每月300美元起'))
  assert.ok(!expandedJapaneseDraft('参加者の25パーセント', '参与者的25%'))
  assert.ok(!expandedJapaneseDraft('参加者の25％', '参与者的25%'))
})

test('one-character nouns need a confirmed case marker and must not stall later clauses', () => {
  assert.equal(japaneseDraft('犬を', '犬を見'), '犬を')
  assert.equal(japaneseDraft('犬', '犬を'), '')
  assert.equal(japaneseDraft('犬を見ました', '犬を見ました'), '犬を見ました')
  assert.equal(japaneseDraft('十は', '十は'), '')
})

test('a noun draft cannot become a definition, an invented question or leftover kana', async () => {
  for (const answer of [
    '生殖细胞是指生殖器官中的细胞，如精子、卵子等。',
    '生殖细胞是什么？',
    '生殖细胞に'
  ]) {
    const { partial, calls, events } = fake()
    partial('生殖細胞に')
    partial('生殖細胞に生じた')
    assert.equal(calls[0].text, '生殖細胞に')
    calls[0].resolve(answer)
    await tick()
    assert.ok(!events.some((event) => event.translated))
  }
})

test('changing the unconfirmed tail keeps the Japanese phrase and does not translate it twice', async () => {
  const { partial, calls, events } = fake()
  partial('明日の会議は')
  partial('明日の会議は東京')
  calls[0].resolve('明天的会议')
  await tick()
  partial('明日の会議は京都')
  assert.equal(events.at(-1).translated, '明天的会议')
  assert.equal(calls.length, 1)
})

test('stable kanji can start a draft, incomplete numbers and long isolated names must wait', () => {
  assert.equal(japaneseDraft('電車', '電車'), '電車')
  assert.equal(japaneseDraft('電車', '電気'), '')
  assert.equal(japaneseDraft('二百', '二百'), '')
  assert.equal(japaneseDraft('ハイランドパークに', 'ハイランドパークに'), '')
})

test('a confirmed place after a location requires a boundary and cannot swallow a longer name', () => {
  assert.equal(japaneseDraft('ここはフランス', 'ここはフランスの'), 'ここはフランス')
  assert.equal(japaneseDraft('ここはフランスの首都です', 'ここはフランスの首都です'), 'ここはフランスの首都です')
  assert.notEqual(japaneseDraft('そこはイタリア', 'そこはイタリアンの店'), 'そこはイタリア')
})

test('a contradicted short noun can be corrected without waiting for three more characters', () => {
  const { usefulJapaneseUpdate } = load('pipeline/Japanese')
  assert.ok(usefulJapaneseUpdate('大使', '大師'))
  assert.ok(!usefulJapaneseUpdate('大使', '大使は'))
  assert.ok(!usefulJapaneseUpdate('大使館', '大使'))
})

test('a draft displaced mid-request can be tried again on fresh agreement', async () => {
  const { partial, calls, events } = fake()
  partial('植物')
  partial('植物')
  partial('食物')
  calls[0].resolve('植物')
  await tick()
  assert.ok(!events.some(e => e.translated))
  partial('植物')
  partial('植物')
  assert.equal(calls.length, 2)
  calls[1].resolve('植物')
  await tick()
  assert.equal(events.at(-1).translated, '植物')
})

test('region hints respect whole words and keep the original Japanese unannotated', async () => {
  const { japaneseInput } = load('pipeline/Japanese')
  assert.equal(japaneseInput('イタリアンの店'), 'イタリアンの店')
  assert.equal(japaneseInput('ドイツからイタリアへ'), 'ドイツから（从德国）イタリア（意大利）へ')
  assert.equal(japaneseInput('ドイツから出発しません'), 'ドイツ（德国）から出発しません')
  const { partial, final, calls, events } = fake()
  partial('イタリア')
  partial('イタリア')
  await tick()
  assert.equal(calls.length, 0)
  assert.equal(events.at(-1).translated, '意大利')
  final('イタリアは晴れです')
  assert.equal(calls[0].text, 'イタリア（意大利）は晴れです')
  calls[0].resolve('意大利（意大利）天气晴朗。')
  await tick()
  assert.equal(events.at(-1).translated, '意大利天气晴朗。')
  assert.equal(events.at(-1).original, 'イタリアは晴れです')
  assert.equal(events.at(-1).sourceLanguage, 'ja')
})

test('a correction at the end cannot rewind a long draft to just its topic', async () => {
  const { partial, final, calls, events } = fake()
  partial('本日は東京の駅で会議を')
  partial('本日は東京の駅で会議をします')
  calls[0].resolve('今天在东京车站开会')
  await tick()
  partial('本日は大阪')
  partial('本日は大阪駅')
  assert.equal(calls.length, 1)
  final('本日は休日です')
  assert.equal(calls[1].text, '本日は休日です')
  calls[1].resolve('今天休息。')
  await tick()
  assert.equal(events.at(-1).translated, '今天休息。')
})

test('a first draft copied in kana uses a different translator only once', async () => {
  const { p, partial, calls, events } = fake()
  let phrases = 0
  p.phraseTranslator = {
    translate: async (text) => {
      phrases++
      return text
    }
  }
  partial('今日の予定は')
  partial('今日の予定は午後')
  await tick()
  assert.equal(calls.length, 1)
  calls[0].resolve('今天的日程')
  await tick()
  partial('今日の予定は午後')
  await tick()
  assert.equal(phrases, 1)
  assert.equal(events.at(-1).translated, '今天的日程')
})

test('preview silence is synthetic and never enters the final waveform', async () => {
  const { jobs, feed, events } = recognizer()
  feed(13, 0.25)
  assert.equal(jobs.length, 0)
  feed(1, 0.25)
  const samples = jobs[0].stream.samples
  assert.equal(samples.length, (8 + 14 + 8) * 320)
  assert.ok(samples.subarray(-8 * 320).every((x) => x === 0))
  feed(8, 0.25)
  feed(18, 0.5)
  feed(19, 0)
  jobs[0].resolve({ text: '電車' })
  await tick()
  assert.equal(events.length, 0)
  const final = jobs[1].stream.samples
  assert.equal(final.length, (8 + 40 + 19) * 320)
  assert.equal(final[30 * 320], 0.5)
  jobs[1].resolve({ text: '電車に乗ります' })
  await tick()
  assert.deepEqual(events, [['final', '電車に乗ります']])
})

test('a confirmed timed sentence releases the next sentence without losing its audio', async () => {
  const { jobs, feed, events, r } = recognizer()
  feed(40, 0.25)
  jobs[0].resolve({ text: '今日は晴れです' })
  await tick()
  const text = '今日は晴れです明日'
  jobs[1].resolve({
    text,
    tokens: [...text],
    timestamps: [0.16, 0.22, 0.28, 0.34, 0.4, 0.46, 0.52, 0.78, 0.84]
  })
  await tick()
  assert.deepEqual(events, [
    ['partial', '今日は晴れです'],
    ['final', '今日は晴れです']
  ])
  assert.equal(r.frames, 48 - Math.ceil((0.52 + 0.06) * 50))
  feed(20, 0.5)
  feed(19, 0)
  jobs[2].resolve({ text: '明日' })
  await tick()
  assert.equal(jobs[3].stream.samples.filter((x) => x === 0.5).length, 20 * 320)
  jobs[3].resolve({ text: '明日は雨です' })
  await tick()
  assert.deepEqual(events.at(-1), ['final', '明日は雨です'])
})

test('pause detection never splits an unconfirmed sentence or a continuing clause', async () => {
  for (const tail of ['今日は晴れですが', '今日は晴れです明日', '今日は曇りです明日']) {
    const { jobs, feed, events } = recognizer()
    feed(40, 0.25)
    jobs[0].resolve({ text: '今日は晴れです' })
    await tick()
    jobs[1].resolve({
      text: tail,
      tokens: [...tail],
      timestamps: [...tail].map((_, i) => 0.12 + i * 0.06)
    })
    await tick()
    assert.equal(events.at(-1)[0], 'partial')
  }
})

test('a loanword after a modifier and a linked verb can advance a long draft', () => {
  assert.equal(japaneseDraft('新しいパソコン', '新しいパソコン'), '新しいパソコン')
  assert.equal(japaneseDraft('新しいパソコン', '新しいパソコンゲーム'), '')
  assert.equal(japaneseDraft('データを確認し', 'データを確認し次に'), 'データを確認し')
  assert.equal(japaneseDraft('データを確認し', 'データを確認しない'), 'データを')
})

test('check an explicit direction reversal only for unambiguous departure countries', () => {
  const { invalidJapaneseTranslation } = load('pipeline/Japanese')
  assert.ok(invalidJapaneseTranslation('イタリアから帰国した', '返回意大利。'))
  assert.ok(invalidJapaneseTranslation('イタリアから出発した', '他前往 意大利。'))
  assert.ok(!invalidJapaneseTranslation('イタリアから帰国した', '他从意大利回国了。'))
  assert.ok(
    !invalidJapaneseTranslation(
      'イタリアから出発してイタリアに戻った',
      '从意大利出发又回到意大利。'
    )
  )
  assert.ok(!invalidJapaneseTranslation('フランスに行った', '前往法国。'))
})

test('an early paraphrase never blocks a final, number or negation', async () => {
  const { rephrasedDraft } = load('pipeline/Japanese')
  assert.ok(rephrasedDraft('下周的会议安排', '有关下周会议', '来週の会議の予定について'))
  assert.ok(!rephrasedDraft('下周的会议安排', '没有安排会议', '来週の会議の予定について'))
  assert.ok(!rephrasedDraft('下周的会议安排', '定在周三3点', '来週の会議の予定について'))
  const { partial, final, calls, events } = fake()
  partial('来週の会議は')
  partial('来週の会議は東京')
  calls[0].resolve('下周的会议安排')
  await tick()
  partial('来週の会議は東京で開く')
  partial('来週の会議は東京で開く')
  calls[1].resolve('有关下周会议')
  await tick()
  assert.equal(events.at(-1).translated, '下周的会议安排')
  final('来週の会議は東京で開く')
  calls[2].resolve('下周在东京开会。')
  await tick()
  assert.equal(events.at(-1).translated, '下周在东京开会。')
})

test('a copied long clause can be retried, but a newer final preempts the retry', async () => {
  const { p, partial, final, calls, events } = fake()
  let retry
  p.japaneseRetry = {
    translate: () =>
      new Promise((resolve) => {
        retry = resolve
      })
  }
  partial('会議は')
  partial('会議は東京')
  calls[0].resolve('会议')
  await tick()
  const clause = '会議は東京の新しい会場で'
  partial(clause + '開催')
  partial(clause + '開催')
  calls[1].resolve(clause)
  await tick()
  assert.equal(typeof retry, 'function')
  final(clause + '開催されません')
  assert.ok(calls[1].signal.aborted)
  retry('会议在东京新会场举行。')
  await tick()
  calls[2].resolve('会议不会在东京新会场举行。')
  await tick()
  assert.equal(events.at(-1).translated, '会议不会在东京新会场举行。')
  assert.ok(!events.some((e) => e.translated === '会议在东京新会场举行。'))
})

test('a number can delimit an agreed modified name without leaking partial digits', () => {
  assert.equal(japaneseDraft('新しいモデル20', '新しいモデル2026年'), '新しいモデル')
  assert.equal(japaneseDraft('新しいモデル', '新しいモデム20'), '')
})

test('the extended speech window keeps previews live, reverts to silence or a bounded cut', async () => {
  for (const length of [545, 740]) {
    const { r, jobs, feed, events } = recognizer()
    feed(40, 0.1)
    jobs[0].resolve({ text: '昨日の会議で' })
    await tick()
    feed(465, 0.1)
    assert.equal(r.finals.length, 0)
    assert.ok(r.preview)
    feed(length - 505, 0.2)
    assert.equal(r.finals.length, length > 700 ? 1 : 0)
    feed(19, 0)
    const count = length > 700 ? 2 : 1
    assert.equal(r.finals.length, count)
    jobs[1].resolve({ text: '古い読み' })
    await tick()
    for (let i = 2; i < 2 + count; i++) {
      jobs[i].resolve({ text: '確定' })
      await tick()
    }
    assert.equal(events.filter(([kind]) => kind === 'final').length, count)
    assert.equal(
      jobs
        .slice(2)
        .reduce((n, job) => n + job.stream.samples.filter((sample) => sample > 0).length, 0),
      length * 320
    )
  }
})

test('a changing quantity waits for final confirmation while stable words remain readable', async () => {
  const { calls, events, partial, final } = fake()
  partial('会場は第207号室で')
  const source = '会場は第27号室で開催します'
  partial(source)
  if (calls.length) {
    calls[0].resolve('会场')
    await tick()
  }
  partial(source)
  calls.at(-1).resolve('会议在27号房间举行。')
  await tick()
  assert.equal(events.at(-1).translated, '会议在…号房间举行。')
  const attempts = calls.length
  final(source)
  assert.equal(calls.length, attempts + 1)
  calls.at(-1).resolve('会议在27号房间举行。')
  await tick()
  assert.equal(events.at(-1).translated, '会议在27号房间举行。')
  assert.ok(events.at(-1).isFinal)
})

test('do not treat a growing number as a revision, or hide an unrelated figure', () => {
  const { JapaneseNumbers } = load('pipeline/Japanese')
  const numbers = new JapaneseNumbers()
  for (const text of ['予算は2', '予算は２０', '予算は200万円で2回']) numbers.observe(text)
  assert.equal(
    numbers.preview('予算は200万円で2回', '预算200万日元，分2次'),
    '预算200万日元，分2次'
  )
  numbers.observe('予算は300万円で2回')
  assert.equal(numbers.preview('予算は300万円で2回', '预算300万日元，分2次'), '预算…万日元，分2次')
  assert.equal(numbers.preview('予算は300万円で2回', '分2次付三百万'), '')
  assert.equal(numbers.preview('予算は300万円で2回', '预算3000万日元，分2次'), '')
})

test('small extensions of a long draft wait, but a new predicate is not delayed', () => {
  const { usefulJapaneseUpdate } = load('pipeline/Japanese')
  const start = '来週の会議は新しい大きな会場で'
  assert.equal(usefulJapaneseUpdate(start, start + '開催予定の'), false)
  assert.equal(usefulJapaneseUpdate(start, start + '開催します'), true)
  assert.equal(usefulJapaneseUpdate(start, start + '開催しません'), true)
})

test('a later topic and a linked action can advance the displayed clause', () => {
  assert.equal(japaneseDraft('昨年の調査では', '昨年の調査では人口'), '昨年の調査')
  assert.equal(japaneseDraft('午後の会議では', '午後の会議ではありません'), '午後の会議')
  assert.equal(japaneseDraft('材料を混ぜて砂糖を', '材料を混ぜて砂糖を入れる'), '材料を混ぜて砂糖を')
  assert.equal(japaneseDraft('お湯を沸かして', 'お湯を沸かして次に'), 'お湯を沸かして')
  assert.notEqual(japaneseDraft('作業を確認して', '作業を確認していない'), '作業を確認して')
  assert.equal(japaneseDraft('その建物', 'その建物'), 'その建物')
  assert.equal(japaneseDraft('その二十', 'その二十'), '')
  assert.equal(japaneseDraft('必ずしも必要では', '必ずしも必要ではない'), '')
})

test('a stray Latin letter in silence does not clear or replace the last real sentence', async () => {
  const { calls, events, partial, final } = fake()
  final('会議は終了です')
  calls[0].resolve('会议结束了。')
  await tick()
  partial('i')
  final('i')
  await tick()
  assert.equal(events.at(-1).translated, '会议结束了。')
  assert.equal(calls.length, 1)
  final('AIの話です')
  assert.equal(calls.at(-1).text, 'AIの話です')
})

test('a model refusal cannot be displayed as the voice of the speaker', async () => {
  const { calls, events, final } = fake()
  final('東京駅に到着します')
  calls[0].resolve('无法翻译。')
  await tick()
  assert.equal(events.at(-1).translated, '')
  final('この文は翻訳できません')
  calls[1].resolve('无法翻译。')
  await tick()
  assert.equal(events.at(-1).translated, '无法翻译。')
})

test('a parenthetical model instruction is not a caption, genuine requests still translate', async () => {
  const { invalidJapaneseTranslation } = load('pipeline/Japanese')
  const reply = '来自机场……（句子未完，请补充后续内容）'
  assert.ok(invalidJapaneseTranslation('空港から', reply))
  assert.ok(invalidJapaneseTranslation('空港から', '从机场（注：原文应为机场入口）'))
  assert.ok(!invalidJapaneseTranslation('原文が不完全です', '原文不完整。'))
  const { partial, final, calls, events } = fake()
  partial('空港から')
  partial('空港から')
  calls[0].resolve(reply)
  await tick()
  assert.ok(!events.some(e => e.translated))
  final('空港から')
  calls[1].resolve('从机场')
  await tick()
  assert.equal(events.at(-1).translated, '从机场')
})

const { confirmPercentage } = load('asr/JapanesePercentage')
const { confirmJapaneseTopic } = load('pipeline/Japanese')

test('only restore a percentage after matching both acoustic readings, caching per window', async () => {
  const samples = new Float32Array(32000).fill(0.25)
  const tokens = ['計', '3', '5', 'の']
  const cache = new Map()
  const clips = []
  const confirm = (times) =>
    confirmPercentage('計35の', tokens, times, samples, cache, async (clip) => {
      clips.push(clip)
      return clips.length === 1 ? '計三十五パーセントの' : '３５％'
    })
  assert.deepEqual(await confirm([0, 0.7, 0.8, 1.5]), ['計', '3', '5%', 'の'])
  assert.equal((await confirm([0, 0.7, 0.8, 1.5])).join(''), '計35%の')
  assert.equal(clips.length, 2)
  assert.equal(clips[1].length - clips[0].length, 1600)
  assert.ok(clips[0].slice(0, 2560).every((x) => x === 0))
  assert.ok(clips[0].slice(-2560).every((x) => x === 0))
  assert.equal(samples[0], 0.25)
  assert.equal(tokens.join(''), '計35の')
  assert.equal(await confirm([0, 0.7, 0.8, 1.95]), undefined)
  assert.equal(await confirm([0, 0.7, 0.8, 0.95]), undefined)
  assert.equal(clips.length, 2)
})

test('a gap alone, a conflicting number or an incomplete decimal is insufficient', async () => {
  const pcm = new Float32Array(32000)
  for (const wrong of ['十五', '百十五パーセント', '一五パーセント', '5%', '15人', '']) {
    const words = ['十五パーセントは', wrong]
    const result = await confirmPercentage(
      '15は', ['15', 'は'], [0.8, 1.4], pcm, new Map(), async () => words.shift()
    )
    assert.equal(result, undefined)
  }
  for (const number of ['00', '2.15', '115', '1,015', '15%']) {
    const text = number + 'は'
    assert.equal(await confirmPercentage(
      text, [number, 'は'], [0.8, 1.4], pcm, new Map(), async () => assert.fail(text)
    ), undefined)
  }
})

test('reset during acoustic confirmation cancels the second read and stale caption', async () => {
  const { r, jobs, events, feed } = recognizer()
  feed(85, 0.25)
  feed(19, 0)
  jobs[0].resolve({ text: '古い' })
  await tick()
  jobs[1].resolve({ text: '8が', tokens: ['8', 'が'], timestamps: [0.7, 1.5] })
  await tick()
  assert.equal(jobs.length, 3)
  r.reset()
  jobs[2].resolve({ text: '八パーセント' })
  await tick()
  assert.equal(jobs.length, 3)
  assert.deepEqual(events, [])
})

test('the two topic probes must agree and nothing from their frames can leak', async () => {
  for (const [question, statement, expected] of [
    ['什么是行李？', '这是行李。', '行李'],
    ['行李是什么？', '这是行李。', '行李'],
    ['行李是什么？', '这是包。', undefined],
    ['行李是什么？', '这是行李。请收好。', undefined],
    ['这是什么？', '这是行李。', undefined],
    ['荷物は何ですか。', '这是行李。', undefined]
  ]) {
    const replies = [question, statement]
    assert.equal(await confirmJapaneseTopic('荷物は', async () => replies.shift(), () => true), expected)
  }
})

test('a topic recovered after two echoes is only a draft, never a final', async () => {
  const { p, partial, final, events, calls } = fake()
  p.phraseTranslator = { translate: async (text) => text }
  partial('荷物は')
  partial('荷物は')
  await tick()
  calls[0].resolve('荷物は')
  await tick()
  assert.equal(calls[1].text, '荷物は何ですか。')
  calls[1].resolve('行李是什么？')
  await tick()
  assert.equal(calls[2].text, 'これは荷物です。')
  calls[2].resolve('这是行李。')
  await tick()
  assert.equal(events.at(-1).translated, '行李')
  assert.equal(events.at(-1).original, '荷物は')
  final('荷物は')
  assert.equal(calls[3].text, '荷物は')
  calls[3].resolve('行李呢？')
  await tick()
  assert.equal(events.at(-1).translated, '行李呢？')
  assert.equal(events.at(-1).isFinal, true)
})

test('a new final preempts a topic check without showing the question', async () => {
  const { p, partial, final, events, calls } = fake()
  p.phraseTranslator = { translate: async (text) => text }
  partial('会社は')
  partial('会社は')
  await tick()
  calls[0].resolve('会社は')
  await tick()
  final('会社は休みです')
  assert.ok(calls[1].signal.aborted)
  calls[1].resolve('公司是什么？')
  await tick()
  assert.equal(calls[2].text, '会社は休みです')
  calls[2].resolve('公司放假。')
  await tick()
  assert.deepEqual(events.filter((e) => e.translated).map((e) => e.translated), ['公司放假。'])
})

const { agreedOpening, japaneseOpening } = load('pipeline/JapaneseOpening')

test('short Japanese openings require agreement and an intact grammatical unit', () => {
  assert.equal(agreedOpening('そこは', 'そこは京都'), 'そこは')
  assert.equal(agreedOpening('あそこは', 'そこは'), '')
  assert.equal(agreedOpening('そのような', 'そのような'), 'そのような')
  assert.equal(japaneseOpening('そのような'), '那样的')
  assert.equal(japaneseOpening('どこから'), '从哪里')
  assert.equal(japaneseOpening('金曜日の'), '周五')
  assert.equal(japaneseOpening('日曜日'), '周日')
  assert.equal(japaneseOpening('火曜'), '周二')
  assert.equal(japaneseOpening('火'), undefined)
  assert.equal(japaneseOpening('僕ら'), '我们')
  assert.equal(japaneseOpening('私'), undefined)
  assert.equal(japaneseOpening('皆さんたちは'), undefined)
  assert.equal(japaneseOpening('私たちは'), '我们')
  assert.equal(japaneseOpening('5分間'), '5分钟')
  assert.equal(japaneseOpening('二晩で'), '两晚')
  assert.equal(japaneseOpening('2021年以前'), '2021年以前')
  assert.equal(japaneseOpening('2021年以降'), '从2021年起')
  for (const input of ['また', 'この', '今', '十', '202', '20分', '1990年以', '20年以内', '2.4秒', 'なかった']) {
    assert.equal(japaneseOpening(input), undefined)
  }
})

test('a date and a noun can be previewed without inventing a verb, never reused as final', async () => {
  const { partial, final, calls, events } = fake()
  partial('2012年以来鉄道は')
  partial('2012年以来鉄道は')
  assert.equal(calls[0].text, '鉄道')
  calls[0].resolve('铁路')
  await tick()
  assert.equal(events.at(-1).translated, '2012年以来，铁路')
  final('2012年以来鉄道は')
  assert.equal(calls[1].text, '2012年以来鉄道は')
  calls[1].resolve('自2012年以来，铁路')
  await tick()
  assert.ok(events.at(-1).isFinal)
})

test('a local grammatical prefix never substitutes for full translation of the final', async () => {
  const { partial, final, calls, events } = fake()
  partial('そこから')
  assert.ok(!events.some((e) => e.translated))
  partial('そこから')
  await tick()
  assert.equal(events.at(-1).translated, '从那里')
  final('そこから')
  assert.equal(calls[0].text, 'そこから')
  calls[0].resolve('从那儿起')
  await tick()
  assert.ok(events.at(-1).isFinal)
  assert.equal(events.at(-1).translated, '从那儿起')
})

test('a final arriving in the same turn cannot promote a local prefix', async () => {
  const { partial, final, calls, events } = fake()
  partial('そこまで')
  partial('そこまで')
  final('そこまで')
  await tick()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].text, 'そこまで')
  calls[0].resolve('到那儿为止')
  await tick()
  assert.equal(events.at(-1).translated, '到那儿为止')
  assert.ok(events.at(-1).isFinal)
})

function speculative() {
  const data = fake()
  const attempts = []
  data.p.phraseTranslator = {
    translate: (text, cb, signal) =>
      new Promise((resolve, reject) => attempts.push({ text, signal, resolve, reject }))
  }
  return { ...data, attempts }
}

test('a noun is translated in isolation, published after its particle agrees and never promoted', async () => {
  const { p, partial, final, calls, events } = fake()
  const nouns = []
  p.nounTranslator = {
    translate: async (text) => { nouns.push(text); return '书' }
  }
  partial('本を')
  await tick()
  assert.deepEqual(nouns, ['本'])
  assert.ok(!events.some(e => e.translated))
  partial('本を')
  await tick()
  assert.equal(events.at(-1).translated, '书')
  assert.equal(events.at(-1).original, '本を')
  final('本を')
  assert.equal(calls[0].text, '本を')
  calls[0].resolve('书。')
  await tick()
  assert.ok(events.at(-1).isFinal)
})

test('an early local translation stays private, is reused on agreement, and is simplified', async () => {
  const { partial, events, attempts } = speculative()
  partial('銀行')
  assert.equal(attempts.length, 1)
  attempts[0].resolve('銀行')
  await tick()
  assert.ok(!events.some(e => e.translated))
  partial('銀行')
  await tick()
  assert.equal(attempts.length, 1)
  assert.equal(events.at(-1).translated, '银行')
  assert.equal(events.at(-1).original, '銀行')
})

test('correction, final, empty recognition, reset and stop discard unconfirmed work', async () => {
  for (const interrupt of ['change', 'empty', 'final', 'reset', 'stop']) {
    const { p, partial, final, calls, events, attempts } = speculative()
    partial('電車')
    if (interrupt === 'change') partial('電気')
    else if (interrupt === 'empty') partial('')
    else if (interrupt === 'final') final('電車が来ない')
    else p[interrupt]()
    assert.equal(attempts[0].signal.aborted, true)
    attempts[0].resolve('电车')
    if (interrupt === 'final') calls[0].resolve('电车没来')
    await tick()
    assert.ok(!events.some(e => e.translated === '电车'))
    if (interrupt === 'final') assert.equal(events.at(-1).translated, '电车没来')
  }
})

test('rejecting an unused speculative draft does not break the following final', async () => {
  const { partial, final, calls, events, attempts } = speculative()
  partial('銀行')
  attempts[0].reject(new Error('timed out'))
  await tick()
  partial('銀行')
  await tick()
  final('銀行は閉まっています')
  calls[0].resolve('银行关门了。')
  await tick()
  assert.equal(events.at(-1).translated, '银行关门了。')
})

test('a cropped onset probe cannot drop any audio from a later Japanese final', async () => {
  const { jobs, feed, events } = recognizer()
  feed(25, 0.05)
  feed(60, 0.5)
  jobs[0].resolve({ text: '' })
  await tick()
  const probe = jobs[1].stream.samples
  assert.equal(probe.length, (32 + 8) * 320)
  assert.equal(probe[0], 0.5)
  feed(19, 0)
  jobs[1].resolve({ text: '話題' })
  await tick()
  assert.deepEqual(events, [['partial', '']])
  const final = jobs[2].stream.samples
  assert.equal(final.length, (8 + 85 + 19) * 320)
  assert.ok(Math.abs(final[8 * 320] - 0.05) < 1e-5)
  assert.equal(final[(8 + 25) * 320], 0.5)
})

test('keep the only explicit weekday, respect relative dates and multi-day statements', () => {
  const { alignWeekday } = load('pipeline/JapaneseOpening')
  const days = [...'月火水木金土日']
  for (const [index, day] of days.entries()) {
    const wanted = '一二三四五六日'[index]
    assert.equal(alignWeekday(day + '曜日は晴れ', '星期日晴天'), '星期' + wanted + '晴天')
    assert.equal(alignWeekday(day + '曜に出発', day + '曜日出发'), '周' + wanted + '出发')
  }
  for (const [source, text] of [
    ['土曜か金曜', '周四或周五'], ['金曜日は晴れ', '周末天气晴朗'],
    ['明日は金曜日', '明天是周四'], ['土曜日に', '一周三次'],
    ['日曜休み', '星期天休息'], ['金曜日', '周二或周三'],
    ['日曜日は雨', '会下雨'], ['朝の会議', '周一开会']
  ]) assert.equal(alignWeekday(source, text), text)
})

test('preview grounded relative dates and complete calendar units, never impute the missing day', () => {
  for (const [source, expected] of [
    ['一昨日', '前天'], ['昨年の', '去年'], ['明後日', '后天'], ['来月は', '下个月'],
    ['今朝', '今天早上'], ['来週', '下周'], ['2028年2月', '2028年2月'],
    ['2028年2月29日に', '2028年2月29日'], ['1999年12月31日', '1999年12月31日']
  ]) assert.equal(japaneseOpening(source), expected)
  for (const unfinished of ['2028年', '2028年1', '2028年3月2', '2028年13月', '2028年00月',
    '2028年2月31日', '2029年2月29日', '2028年2月00日', '前', '昨日から', '今朝まで']) {
    assert.equal(japaneseOpening(unfinished), undefined)
  }
  assert.equal(agreedOpening('2028年2月', '2028年3月'), '')
  assert.equal(agreedOpening('2028年2月', '2028年2月1'), '2028年2月')
})

test('opening words require agreement and whole-word evidence', () => {
  assert.equal(japaneseOpening('どれを'), '哪个')
  assert.equal(japaneseOpening('それでも'), '即便如此')
  assert.equal(japaneseOpening('これは'), '这个')
  assert.equal(japaneseOpening('韓国'), '韩国')
  assert.equal(agreedOpening('米国', '米国の'), '米国')
  assert.equal(agreedOpening('日本', '日本語'), '')
  assert.equal(agreedOpening('実は', '実際'), '')
  assert.equal(japaneseDraft('中知', '中知'), '')
  assert.equal(japaneseDraft('電車', '電車'), '電車')
})

test('only one replacement may be prepared and the new word needs its own confirmation', async () => {
  const { partial, events, attempts } = speculative()
  partial('電車')
  partial('会社')
  assert.equal(attempts.length, 2)
  assert.ok(attempts[0].signal.aborted)
  attempts[0].resolve('电车')
  attempts[1].resolve('公司')
  await tick()
  assert.ok(!events.some(e => e.translated))
  partial('会社')
  await tick()
  assert.equal(events.at(-1).translated, '公司')
  const b = speculative()
  for (const s of ['会社', '電車', '銀行']) b.partial(s)
  assert.equal(b.attempts.length, 2)
  assert.ok(b.attempts.every(a => a.signal.aborted))
})

test('a revised calendar draft cannot become a final without translating the whole utterance', async () => {
  const { partial, final, calls, events } = fake()
  partial('2024年5月')
  partial('2024年5月')
  await tick()
  assert.equal(events.at(-1).translated, '2024年5月')
  final('2024年6月')
  assert.equal(calls[0].text, '2024年6月')
  calls[0].resolve('2024年6月')
  await tick()
  assert.ok(events.at(-1).isFinal)
  assert.equal(events.at(-1).translated, '2024年6月')
})

test('kana noise can preserve private work but never supplies a missing confirmation', async () => {
  const { partial, attempts, events } = speculative()
  partial('電車')
  partial('で')
  attempts[0].resolve('电车')
  partial('電車')
  await tick()
  assert.equal(attempts.length, 1)
  assert.ok(!attempts[0].signal.aborted)
  assert.ok(!events.some(e => e.translated))
  partial('電車')
  await tick()
  assert.equal(events.at(-1).translated, '电车')
  const b = speculative()
  for (const input of ['電車', 'で', 'でん', 'で', 'て']) b.partial(input)
  assert.ok(b.attempts[0].signal.aborted)
})

test('recheck an isolated kanji pair without a synthetic endpoint or a higher audio offset', async () => {
  const { jobs, feed } = recognizer()
  feed(80, 0.25)
  jobs[0].resolve({ text: '' })
  await tick()
  jobs[1].resolve({ text: '銀行' })
  await tick()
  feed(2, 0.25)
  assert.ok(jobs[2].stream.samples.every(x => x === 0.25))
  assert.equal(jobs[2].stream.samples.length, (32 + 8 + 2) * 320)
})

test('short spoken deictics need a third read and can be refined before a full sentence', async () => {
  const { partial, final, calls, events } = fake()
  partial('これ')
  partial('これ')
  await tick()
  assert.ok(!events.some(e => e.translated))
  partial('これ')
  await tick()
  assert.equal(events.at(-1).translated, '这个')
  partial('これら')
  partial('これら')
  await tick()
  assert.equal(events.at(-1).translated, '这些')
  final('これら')
  assert.equal(calls[0].text, 'これら')
  calls[0].resolve('这些。')
  await tick()
  assert.equal(events.at(-1).translated, '这些。')
  assert.ok(events.at(-1).isFinal)
})

test('neither a changing syllable nor an incomplete era authorizes an early cue', async () => {
  const { partial, events } = fake()
  for (const text of ['まず', 'まず', 'まずい', 'それ', 'それ', '', 'それ']) partial(text)
  await tick()
  assert.ok(!events.some(e => e.translated))
  assert.equal(japaneseOpening('2010年代に'), '2010年代')
  assert.equal(japaneseOpening('21世紀'), '21世纪')
  for (const input of ['21世', '2010年', '2003年代', '0世紀', 'これに']) {
    assert.equal(japaneseOpening(input), undefined)
  }
})

test('match a spoken short form of a region without completing a truncated name', () => {
  const { japaneseRegion } = load('pipeline/Japanese')
  assert.equal(japaneseRegion('アメリカ'), '美国')
  assert.equal(japaneseRegion('バチカン'), '梵蒂冈')
  assert.equal(japaneseRegion('バチカ'), undefined)
  assert.equal(japaneseRegion('アメリカン'), undefined)
})

test('island regions work both with Electron ICU aliases and standalone CLDR names', () => {
  const { japaneseRegion } = load('pipeline/Japanese')
  assert.equal(japaneseRegion('フォークランド'), '福克兰')
  assert.equal(japaneseRegion('フォークランド諸島の'), '福克兰群岛')
  assert.equal(japaneseRegion('ケイマン諸島'), '开曼群岛')
  assert.equal(japaneseRegion('フォークラン'), undefined)
  assert.equal(japaneseRegion('フォークランドス'), undefined)
})

test('keep word boundaries when the first Japanese compound grows', () => {
  const { agreedJapaneseHead } = load('pipeline/Japanese')
  assert.equal(agreedJapaneseHead('地球', '地球上'), '地球')
  assert.equal(agreedJapaneseHead('国際', '国内'), '')
  assert.equal(agreedJapaneseHead('一部', '一部地域'), '')
  assert.equal(agreedJapaneseHead('会社', '会社3'), '')
  assert.equal(agreedJapaneseHead('必要', '必要ない'), '')
  assert.equal(agreedJapaneseHead('始ま', '始まった'), '')
})

test('an equally long noun correction may update an established phrase but a rollback may not', async () => {
  const { usefulJapaneseUpdate } = load('pipeline/Japanese')
  assert.ok(usefulJapaneseUpdate('事業の大部分は', '授業の大部分は'))
  assert.ok(usefulJapaneseUpdate('会社の会議室で', '本社の会議室で'))
  assert.ok(!usefulJapaneseUpdate('会社の会議室で', '本社の会議'))
  assert.ok(!usefulJapaneseUpdate('会社の会議室で', '会社の会議室と'))
  const { partial, events, calls } = fake()
  partial('事業の大部分は')
  partial('事業の大部分は')
  calls[0].resolve('大部分事业')
  await tick()
  partial('授業の大部分はこ')
  partial('授業の大部分は公開')
  assert.equal(calls[1].text, '授業の大部分は')
  calls[1].resolve('大部分课程')
  await tick()
  assert.equal(events.at(-1).translated, '大部分课程')
})

test('independent loanword drafts do not guess at a growing katakana name', async () => {
  assert.equal(agreedOpening('ホテル', 'ホテルの'), 'ホテル')
  assert.equal(agreedOpening('データ', 'データベース'), '')
  assert.equal(agreedOpening('アプリ', 'アプリケーション'), '')
  assert.equal(agreedOpening('キャンセ', 'キャンセル'), '')
  assert.equal(japaneseOpening('同じ'), '相同的')
  const { partial, final, events, calls } = fake()
  partial('キャンセル')
  partial('キャンセル')
  await tick()
  assert.equal(events.at(-1).translated, '取消')
  final('キャンセルできません')
  assert.equal(calls[0].text, 'キャンセルできません')
  calls[0].resolve('不能取消。')
  await tick()
  assert.equal(events.at(-1).translated, '不能取消。')
  assert.ok(events.at(-1).isFinal)
})

test('the model and both acoustic readings must agree before an unfinished word stream can be shown', async () => {
  const { p, events, partial, final } = fake()
  let push, finish
  p.phraseTranslator = {
    translate: (_text, cb) => new Promise(resolve => { push = cb; finish = resolve })
  }
  partial('銀行')
  assert.equal(typeof push, 'function')
  push('银行')
  assert.ok(!events.some(e => e.translated))
  partial('銀行')
  assert.equal(events.at(-1).translated, '银行')
  assert.ok(!events.at(-1).isFinal)
  // The draft alone cannot satisfy a final. Wait for a complete model response.
  final('銀行')
  assert.ok(!events.some(e => e.isFinal))
  finish('银行。')
  await tick()
  assert.equal(events.at(-1).translated, '银行。')
  assert.ok(events.at(-1).isFinal)
})

test('streaming word agreement never exposes mismatched, obsolete, or truncated generated text', async () => {
  for (const step of ['change', 'reset', 'stop', 'empty']) {
    const { p, events, partial } = fake()
    const attempts = []
    p.phraseTranslator = { translate: (text, cb) => new Promise(resolve => attempts.push({ cb, resolve })) }
    partial('銀行')
    partial('銀行')
    const request = attempts[0]
    for (const value of ['银', '銀行', '银行是', '请提供', '銀行です']) request.cb(value)
    assert.ok(!events.some(e => e.translated))
    if (step === 'change') partial('会社')
    else if (step === 'empty') partial('')
    else p[step]()
    request.cb('银行')
    request.resolve('银行')
    await tick()
    assert.ok(!events.some(e => e.translated))
  }
})

test('discard a visible provisional word when the rest of the stream fails validation', async () => {
  const { p, partial, events, calls, final } = fake()
  let reject
  p.phraseTranslator = {
    translate: (_text, cb) => new Promise((_done, fail) => { cb('银行'); reject = fail })
  }
  partial('銀行')
  partial('銀行')
  assert.equal(events.at(-1).translated, '银行')
  reject(new Error('stream truncated'))
  await tick()
  assert.ok(events.at(-1).reset)
  final('銀行は閉まっています')
  assert.equal(calls[0].text, '銀行は閉まっています')
  calls[0].resolve('银行关门了。')
  await tick()
  assert.ok(events.at(-1).isFinal)
  assert.equal(events.at(-1).translated, '银行关门了。')
})

test('translate a complete Japanese possessive without anticipating its object', async () => {
  for (const [ja, zh] of [['私の', '我的'], ['彼の', '他的'], ['彼女の', '她的'], ['彼らの', '他们的'],
    ['鳥の', '鸟的'], ['山の', '山的'], ['虎の', '老虎的'], ['島の', '岛屿的']]) {
    assert.equal(japaneseOpening(ja), zh)
    assert.equal(agreedOpening(ja, ja+'次'), ja)
  }
  for (const s of ['鳥', '彼', '彼は', '二の', '月の', 'その', 'あの'])
    assert.equal(japaneseOpening(s), undefined)
  const {partial,final,events,calls}=fake()
  partial('彼の')
  partial('彼の')
  await tick()
  assert.equal(events.at(-1).translated, '他的')
  final('彼の作品です')
  assert.equal(calls.at(-1).text,'彼の作品です')
  calls.at(-1).resolve('这是他的作品。')
  await tick()
  assert.equal(events.at(-1).translated,'这是他的作品。')
})

test('a complete attribute is provisional and a pending negation remains open', () => {
  for (const [s,t] of [['赤い','红色的'],['冷たい','冰冷的'],['短い','短的'],['重要な','重要的']])
    assert.equal(japaneseOpening(s),t)
  for (const s of ['新し','寒く','長かった','高くない','熱ければ'])
    assert.equal(japaneseOpening(s),undefined)
  for (const s of ['言うまで','いうまでも','説明するまでもな'])
    assert.equal(japaneseDraft(s,s),'')
  assert.equal(japaneseOpening('言うまでもなく'),'不用说')
  assert.equal(japaneseOpening('言うまでもない'),'不言而喻')
})

test('do not interpret a short or changing kana lead as a connective', async () => {
  const {partial,events,final,calls}=fake()
  for (let i=0;i<9;i++) partial('また')
  await tick()
  assert.ok(!events.some(e=>e.translated))
  partial('また')
  await tick()
  assert.equal(events.at(-1).translated,'另外')
  final('また')
  assert.equal(calls[0].text,'また')
  calls[0].resolve('再次。')
  await tick()
  assert.equal(events.at(-1).translated,'再次。')
  assert.equal(agreedOpening('また','または',12),'')
  assert.equal(agreedOpening('一方','一方通行',4),'')
  assert.equal(agreedOpening('まず','まず',3),'')
})

test('restore left context after the initial acoustic probe and keep final audio exact', async () => {
  const {r,jobs,feed}=recognizer()
  feed(90,0.125)
  jobs[0].resolve({text:''})
  await tick()
  jobs[1].resolve({text:'書類'})
  await tick()
  const anchor=r.previewStart
  assert.equal(anchor,90+8-32)
  feed(22,0.25)
  const revisit=r.preview
  assert.equal(revisit.offset,anchor-18)
  // At frame 20 the cadence switches to four frames. The last two
  // frames do not trigger another preview but must appear in the final.
  assert.equal(revisit.recorded, (50 + 20) * 320)
  assert.equal(revisit.samples.filter(x => x === 0.125).length, 50 * 320)
  assert.equal(revisit.samples.filter(x => x === 0.25).length, 20 * 320)
  feed(19,0)
  jobs[2].resolve({text:'書類の紹介'})
  await tick()
  const samples=jobs[3].stream.samples
  assert.equal(samples.filter(x=>x===0.125).length,90*320)
  assert.equal(samples.filter(x=>x===0.25).length,22*320)
  jobs[3].resolve({text:'書類の紹介'})
  await tick()
})

test('do not release a transient adjective in a run of Japanese numbers', async () => {
  const {partial,events}=fake()
  for (const source of ['七','七','長い','長い','長い','七い','七十','七十八']) partial(source)
  await tick()
  assert.equal(events.some(e=>e.translated),false)
  assert.equal(agreedOpening('長い','長い旅行',1),'長い')
  assert.equal(agreedOpening('長い','長い',4),'長い')
  assert.equal(agreedOpening('長い','長い',3),'')
})

test('confirmed occupational nouns get complete Chinese terms and contextual finals', async () => {
  const {partial,events,final,calls}=fake()
  partial('科学者')
  assert.equal(events.some(e=>e.translated),false)
  partial('科学者')
  await tick()
  assert.equal(events.at(-1).translated,'科学家')
  assert.equal(calls.length,0)
  final('科学者たちは発表した')
  assert.equal(calls[0].text,'科学者たちは発表した')
  calls[0].resolve('科学家们宣布了。')
  await tick()
  assert.ok(events.at(-1).isFinal)
  assert.equal(japaneseOpening('科学'),undefined)
  assert.equal(japaneseOpening('科学者た'),undefined)
})

test('short filler sounds cannot exhaust the high-frequency opening window', async () => {
  const {r,jobs,feed}=recognizer()
  feed(14,0.25)
  const words=['そす','はい','はい','こんにちは']
  for(const [i,word] of words.entries()){
    assert.equal(r.quickUntil,0)
    jobs[i].resolve({text:word})
    await tick()
    if(i<words.length-1)feed(i===0?2:1,0.25)
  }
  assert.ok(r.quickUntil>r.frames)
})

test('a stable existential count needs a noun boundary, not a numeral or an alternative', async () => {
  for (const text of ['45','45あ','45ある','45あるいは','45いる','45いるか','7.5ある施設','031ある施設'])
    assert.equal(agreedOpening(text,text),'')
  assert.equal(agreedOpening('44ある施設','45ある施設'),'')
  assert.equal(agreedOpening('45ある施設','45いる参加者'),'')
  assert.equal(agreedOpening('45ある施設','45ある建物'),'45ある')
  const {partial,final,events,calls}=fake()
  partial('45ある施')
  partial('45ある施設')
  await tick()
  assert.equal(events.at(-1).translated,'共有45')
  assert.equal(events.at(-1).original,'45ある')
  partial('45ある施設のうち最初に')
  partial('45ある施設のうち最初に')
  assert.ok(calls.some(x=>x.text.length>5))
  final('45ある施設のうち最初に閉館します')
  await tick()
  assert.ok(!events.some(e=>e.translated==='共有45' && e.isFinal))
})

test('contradicted count must not reveal a guessed quantity', async () => {
  const {partial,events}=fake()
  for(const text of ['15ある店','50ある店','50ある店舗']) partial(text)
  await tick()
  assert.ok(!events.some(e=>e.translated))
})

function copiedPerson() {
  const h = fake()
  const checks = []
  const translator = {
    translate: (input, _, signal) =>
      new Promise((resolve) => checks.push({ input, signal, resolve }))
  }
  h.p.personContext = h.p.personName = translator
  h.p.phraseTranslator = { translate: async (text) => text.slice(0, -1) }
  const begin = async (source = '彼ジョージは') => {
    h.partial(source)
    h.partial(source)
    await tick()
    assert.equal(h.calls[0].text, source)
    h.calls[0].resolve(source)
    await tick()
  }
  return { ...h, checks, begin }
}

test('a copied personal name can appear provisionally only on two agreeing readings', async () => {
  const { begin, checks, events, final, calls } = copiedPerson()
  await begin()
  assert.equal(checks[0].input, '彼（ジョージ）は')
  checks[0].resolve('乔治')
  await tick()
  assert.equal(checks[1].input, 'ジョージ')
  assert.ok(!events.some(e => e.translated))
  checks[1].resolve('乔治')
  await tick()
  assert.equal(events.at(-1).translated, '乔治')
  assert.equal(events.at(-1).original, '彼ジョージは')
  assert.equal(events.at(-1).isFinal, false)
  final('彼ジョージは')
  assert.equal(calls[1].text, '彼ジョージは')
  calls[1].resolve('他是乔治。')
  await tick()
  assert.equal(events.at(-1).translated, '他是乔治。')
})

test('reject person probes with conflicting spellings, commentary or no pronoun', async () => {
  for (const text of ['她叫朱莉亚', '无法翻译', 'ジョージ', '乔治是', '乔治']) {
    const { begin, checks, events } = copiedPerson()
    await begin('彼女ジュリアは')
    checks[0].resolve(text)
    await tick()
    if (text === '乔治') checks[1].resolve('朱莉亚')
    else assert.equal(checks.length, 1)
    await tick()
    assert.ok(!events.some(e => e.translated))
  }
  const { checks, begin } = copiedPerson()
  await begin('カリウムは')
  assert.equal(checks.length, 0)
})

test('a fresh final, reset or new reading prevents a stale name from reaching the screen', async () => {
  for (const action of ['final', 'reset', 'correct']) {
    const { begin, checks, events, calls, p, partial, final } = copiedPerson()
    await begin()
    if (action === 'final') final('彼ジョージは')
    if (action === 'reset') p.reset()
    if (action === 'correct') partial('彼ジョンは')
    if (action !== 'correct') assert.ok(checks[0].signal.aborted)
    checks[0].resolve('乔治')
    await tick()
    assert.equal(checks.length, 1)
    assert.ok(!events.some(e => e.translated))
    if (action === 'final') {
      assert.equal(calls[1].text, '彼ジョージは')
      calls[1].resolve('乔治本人')
      await tick()
      assert.equal(events.at(-1).translated, '乔治本人')
      assert.equal(events.at(-1).isFinal, true)
    }
  }
})

test('a longer queued draft retaining the complete name must not discard the checked word', async () => {
  const { begin, checks, events, partial, p } = copiedPerson()
  await begin()
  checks[0].resolve('乔治')
  await tick()
  assert.equal(checks.length, 2)
  partial('彼ジョージは基本的に')
  partial('彼ジョージは基本的に')
  assert.equal(p.draft.text, '彼ジョージは基本的に')
  let finish
  p.phraseTranslator = { translate: () => new Promise(resolve => { finish = resolve }) }
  checks[1].resolve('乔治')
  await tick()
  assert.equal(events.at(-1).translated, '乔治')
  assert.equal(p.active.work.text, '彼ジョージは基本的に')
  finish('乔治基本上')
  await tick()
  assert.equal(events.at(-1).translated, '乔治基本上')
  p.reset()
})

test('a corrected name must win even after the first person check has succeeded', async () => {
  const { begin, checks, events, partial, p } = copiedPerson()
  await begin()
  checks[0].resolve('乔治')
  await tick()
  partial('彼マイケルは基本的に')
  partial('彼マイケルは基本的に')
  checks[1].resolve('乔治')
  await tick()
  assert.ok(!events.some(e => e.translated === '乔治'))
  p.reset()
})

test('conflicting compounds keep the speculative translation private until convergence', async () => {
  const { partial, attempts, events } = speculative()
  partial('電気')
  partial('電車')
  assert.equal(attempts.length, 2)
  assert.ok(attempts[0].signal.aborted)
  attempts[1].resolve('电车')
  for (let i = 2; i <= 5; ++i) partial('電車')
  await tick()
  assert.ok(!events.some(e => e.translated))
  partial('電車')
  await tick()
  assert.equal(events.at(-1).translated, '电车')
  assert.equal(attempts.length, 2)
})

test('a particle settles a disputed head and a contradictory final takes priority', async () => {
  const { partial, attempts, events, final, calls } = speculative()
  for (const word of ['電気', '電車', '電車']) partial(word)
  attempts[1].resolve('电车')
  await tick()
  assert.ok(!events.some(e => e.translated))
  partial('電車の')
  await tick()
  assert.equal(events.at(-1).translated, '电车')
  final('電気の料金')
  assert.equal(calls[0].text, '電気の料金')
  calls[0].resolve('电费')
  await tick()
  assert.ok(events.at(-1).isFinal)
  assert.equal(events.at(-1).translated, '电费')
})

test('a rejected private candidate cannot escape on reset, and the next segment is independent', async () => {
  const { p, partial, attempts, events } = speculative()
  for (const word of ['銀行', '銀座', '銀座']) partial(word)
  p.reset()
  attempts[1].resolve('过时代码')
  partial('銀行')
  partial('銀行')
  attempts.at(-1).resolve('银行')
  await tick()
  assert.deepEqual(events.filter(e => e.translated).map(e => e.translated), ['银行'])
})

test('an over-specific expansion of a two-kanji draft cannot replace a contextual final', async () => {
  const { partial, calls, events, final } = fake()
  partial('旅行')
  partial('旅行')
  calls[0].resolve('下周出国旅行')
  await tick()
  assert.ok(!events.some(e => e.translated))
  final('旅行')
  calls[1].resolve('旅行')
  await tick()
  assert.equal(events.at(-1).translated, '旅行')
  assert.equal(events.at(-1).isFinal, true)
})
