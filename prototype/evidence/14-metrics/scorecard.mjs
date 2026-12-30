// Fixed development set. All report variants are derived from the same two runs.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { meanLateMs } from './metrics.mjs'
export { meanLateMs }

const local = (path) => fileURLToPath(new URL(path, import.meta.url))
const sum = (rows, fn) => rows.reduce((n, r) => n + fn(r), 0)
const ratio = (n, d) => (d ? ((100 * n) / d).toFixed(1) + '% (' + n + '/' + d + ')' : '未测')
const time = (v) => (v == null ? '未测' : v.toFixed(1) + ' ms')
const models = ['0.8B', '2B']

export function values({ groups, rows, quality }) {
  const p = groups.pairs.pairs,
    g = groups.recordings
  assert.ok(p.n === 3 && g.anchors.total === 9, 'This card requires the fixed reference set')
  const review = rows.find((r) => String(r.id) === '1752')
  const roi = rows.find((r) => r.id === 'player')?.overlap
  const lag = p.detail.lag
  return [
    ratio(p.detail.readableBeforeNext[7], p.n),
    ratio(p.detail.beforeNext, p.n),
    time(meanLateMs(rows)),
    ratio(g.anchors.hits, g.anchors.total),
    review?.pages ? time(sum(review.review, (f) => f.to - f.from)) : '未测',
    ratio(g.shortPages[7], g.pages),
    g.erasedPer100?.toFixed(2) ?? '未测',
    roi ? roi.riskPct.toFixed(2) + '%' : '未测',
    lag?.n ? time(lag.p50) + ' / ' + time(lag.p95) : '未测',
    time(Math.max(...rows.map((r) => r.worstFeedMs))),
    g.addedPerSecond?.toFixed(2) ?? '未测',
    g.removedPerSecond?.toFixed(2) ?? '未测',
    time(g.readingGapMs[7].mean) + ' / ' + time(g.readingGapMs[7].p95),
    quality ? quality.werPct.toFixed(2) + '%' : '未测',
    quality ? quality['chrF++'].toFixed(2) : '未测',
    quality ? quality['BLEU-zh'].toFixed(2) : '未测'
  ]
}

const definitions = [
  ['下一句前预计读完率 ↑', '≥1/3', '关键细节稳定出现、预计读完且无已知冲突的句数 ÷ 3'],
  ['下一句前上屏率 ↑', '≥2/3', '关键细节在下句前稳定命中的句数 ÷ 3'],
  ['每句平均迟到 ↓', '≤74 / 55 ms', '对每句取 max(0, 细节命中 − 下句起音)，有未命中则留空'],
  ['参考词组命中率 ↑', '≥8/9', '真人录音稳定命中的参考词组数 ÷ 9'],
  ['指定错句可见时长 ↓', '0 ms', '录音 1752 中已知误导短语的可见时长之和'],
  ['预计读不完页占比 ↓', '≤18.75% / 25%', '时间不足的页数 ÷ 总页数，按每秒 7 字估算'],
  ['每百字回删数 ↓', '≤90 / 50', '同页更新回删的后缀字数 × 100 ÷ 末版总字数'],
  ['波形区域相交时长占比 ↓', '0%', '默认浮窗与演示波形区域相交时长 ÷ 17.74 秒'],
  ['细节延迟 P50 / P95 ↓', '≤300 / 500 ms', '指定中文词组稳定命中减离线英文词尾，负值按 0 计'],
  ['最大音频输入迟到 ↓', '≤20 ms', '全部样本实际投递时间减计划时间的最大值'],
  ['每秒新增字数', '观察分布', '同页对齐后新增字数含新页首版 ÷ 字幕可见秒数'],
  ['每秒改写字数 ↓', '≤1.33 / 0.89', '同页被删除或替换的旧字数 ÷ 字幕可见秒数'],
  [
    '每页阅读缺口均值 / P95 ↓',
    '均值 ≤214 / 148 ms',
    '逐页取 max(0, 预计读完 − 翻页或清屏)，含零值'
  ],
  ['WER ↓', '同集不升', '归一化英文的 (替换 + 删除 + 插入) ÷ 参考词数'],
  ['chrF++ ↑', '同集不降', 'SacreBLEU 2.5.1，字符 6 阶、词 2 阶'],
  ['BLEU-zh ↑', '同集不降', 'SacreBLEU 2.5.1，中文分词，语料级得分']
]

function render(runs, detailed) {
  const samples = models.flatMap((model) => runs.map((run) => run[model]))
  const columns = samples.map(values)
  const header = ['量化指标', '0.8B 首轮', '0.8B 复测', '2B 首轮', '2B 复测', '试行目标']
  if (detailed) header.push('算法')
  const table = [header, header.map((_, i) => (i > 0 && i < 5 ? '---:' : '---'))]
  definitions.forEach(([name, target, formula], i) => {
    const row = [name, ...columns.map((c) => c[i]), target]
    if (detailed) row.push(formula)
    table.push(row)
  })
  const bad = samples.filter((s) =>
    s.rows.some((r) => r.framesLate > 0 || r.worstFeedMs > 20)
  ).length
  const moved = samples.map((s) => s.rows.find((r) => r.id === 'player')?.movedUp?.riskPct)
  const root = 'prototype/evidence'
  const study = detailed ? '..' : root + '/14-metrics'
  const history = detailed
    ? '../../11-optimize/results/quality.json'
    : root + '/11-optimize/results/quality.json'
  const baseline = JSON.parse(readFileSync(local('../11-optimize/results/quality.json')))
  const q = (m) => baseline.scores[m + ' app']
  const coverage = samples.map((s) => {
    const p = s.groups.pairs.pairs
    return ['base', 'detail', 'full'].map((level) => p[level].beforeNext + '/' + p.n)
  })
  const sameCoverage = new Set(coverage.map((c) => c.join(','))).size === 1
  const lines = [
    '每档各跑两轮，每轮使用同一批 **3 条 FLEURS 真人录音、3 组合成双句和 1 条演示音轨**。本机 llama.cpp 实际推理，隐藏 Electron 窗口记录字幕。下表的目标用于开发回归，两档目标依次为 0.8B 和 2B。',
    sameCoverage
      ? '**下一句开始前能看到多少信息？**　两档两轮的结果相同。基本意思上屏 ' +
        coverage[0][0] +
        '，包含关键细节 ' +
        coverage[0][1] +
        '，补齐所有限定信息 ' +
        coverage[0][2] +
        '。例如“销售额增长”“销售额增长 15%”“去年销售额增长 15%”分别对应这三层。'
      : '**下一句前上屏率**　主表按关键细节统计。[完整报告](' +
        study +
        '/results/scorecard.md)另列基本意思和全部限定信息。',
    table.map((c) => '| ' + c.join(' | ') + ' |').join('\n'),
    '**读数范围**　跟句和细节延迟取合成双句，英文词尾由离线模型估计。三条样本的 P95 就是最大值。阅读负担、回删和错句用真人录音统计，阅读速度按每秒 7 字估算。词组命中率只检查预先指定的表达。表中有 ' +
      bad +
      '/4 组超过 20 ms 输入预算，保留所有样本，不能据此判定发布达标或模型优劣。',
    '**受控布局**　波形区域位于项目演示播放器的 1440 × 720 画面内。' +
      (moved.every((n) => n === 0)
        ? '把浮窗上移 122 像素后，四组相交时长均为 0%。'
        : '上移 122 像素的对照值见逐条结果。') +
      '这里只计算矩形相交，不代表真实视频内容不可辨认的比例。',
    '**质量回归**　表中 WER、chrF++ 和 BLEU-zh 只取 3 条真人录音的定稿。另列[历史 ' +
      baseline.n +
      ' 条 FLEURS 分数](' +
      history +
      ')，请在相同语料上比较版本。',
    [
      '| 历史全量结果 | WER ↓ | chrF++ ↑ | BLEU-zh ↑ |',
      '| --- | ---: | ---: | ---: |',
      ...models.map(
        (m) =>
          '| ' +
          m +
          ' | ' +
          baseline.asr.app.wer_pct.toFixed(2) +
          '% | ' +
          q(m)['chrF++'].toFixed(2) +
          ' | ' +
          q(m)['BLEU-zh'].toFixed(2) +
          ' |'
      )
    ].join('\n')
  ]
  if (detailed) {
    lines.push(
      '**下一句前上屏率分解**　后三列是各句关键细节的上屏时间相对下一句起音的差值。负数表示提前，正数表示迟到。'
    )
    lines.push(
      [
        '| 模型与轮次 | 基本意思 | 关键细节 | 完整限定 | 每年变暖 | 未批准预算 | 增长 15% |',
        '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
        ...samples.map((s, i) => {
          const delta = [1, 2, 3].map((id) => {
            const margin = s.rows.find((r) => r.id === 'pair-' + id).detail.marginMs
            return margin == null ? '未命中' : (margin < 0 ? '+' : '') + time(-margin)
          })
          return '| ' + [header[i + 1], ...coverage[i], ...delta].join(' | ') + ' |'
        })
      ].join('\n')
    )
    lines.push('**复核分母**　按表头四列顺序列出每组明细。缺失时显示“未测”，真实为零的分数保留 0。')
    lines.push(
      [
        '| 模型与轮次 | 词尾命中 / 标注 | 500 ms 内命中 | 英文 S / D / I / N | 波形相交毫秒数 | 上移后相交率 |',
        '| --- | ---: | ---: | ---: | ---: | ---: |',
        ...samples.map((s, i) => {
          const lag = s.groups.pairs.pairs.detail.lag
          const player = s.rows.find((r) => r.id === 'player')
          const e = s.quality?.errors
          return (
            '| ' +
            [
              header[i + 1],
              lag ? lag.n + '/' + lag.labeled : '未测',
              lag?.within500 ?? '未测',
              e ? [e.S, e.D, e.I, e.N].join(' / ') : '未测',
              time(player?.overlap?.intersectionMs),
              moved[i] == null ? '未测' : moved[i] + '%'
            ].join(' | ') +
            ' |'
          )
        })
      ].join('\n')
    )
    lines.push(
      'S、D、I、N 分别为英文替换词数、删除词数、插入词数和参考词数。回删、改写、阅读缺口均值、平均迟到和读不完页占比的目标来自[初始开发基线](../README.md#固定目标)减半，固定后不随每轮结果移动。'
    )
    lines.push(
      '**不同阅读速度的估算**　每列按照每秒 5、7、9 字的顺序列出。句数取合成双句，页数和缺口取真人录音。'
    )
    lines.push(
      [
        '| 模型与轮次 | 下一句前预计读完句数 | 预计读不完页数 | 每页平均缺口（ms） |',
        '| --- | ---: | ---: | ---: |',
        ...samples.map((s, i) => {
          const g = s.groups.recordings,
            p = s.groups.pairs.pairs
          const atSpeeds = (fn) => [5, 7, 9].map(fn).join(' · ')
          return (
            '| ' +
            [
              header[i + 1],
              atSpeeds((v) => p.detail.readableBeforeNext[v] + '/' + p.n),
              atSpeeds((v) => (g.pages ? g.shortPages[v] + '/' + g.pages : '未测')),
              atSpeeds((v) => g.readingGapMs[v].mean?.toFixed(1) ?? '未测')
            ].join(' | ') +
            ' |'
          )
        })
      ].join('\n')
    )
  }
  lines.push(
    '[复现说明](' +
      study +
      '/README.md) · [首轮 JSON](' +
      study +
      '/results/summary.json) · [复测 JSON](' +
      study +
      '/results/repeat.json) · [词尾标注](' +
      study +
      '/results/alignment.json)'
  )
  return lines.join('\n\n')
}

const replay = (args) =>
  execFileSync(process.execPath, [local('report.mjs'), ...args], { encoding: 'utf8' })
const fmt = (obj) => JSON.stringify(obj, null, 2) + '\n'
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values: opt, positionals: tags } = parseArgs({
    allowPositionals: true,
    options: {
      write: { type: 'boolean' },
      check: { type: 'boolean' }
    }
  })
  assert.ok(
    !tags.length || (tags.length === 2 && tags[0] !== tags[1]),
    'Pass two distinct run tags or neither'
  )
  assert.ok(!(opt.write && opt.check))
  const args = tags.length
    ? tags.map((t) => ['--tag', t])
    : [[], ['--input', local('results/repeat.jsonl')]]
  const runs = args.map((a) => JSON.parse(replay([...a, '--json'])))
  const card = '# LiveSub · 13 项工程指标和 3 项质量指标\n\n' + render(runs, true) + '\n'
  if (opt.write || opt.check) {
    const cache = {}
    for (const run of runs)
      for (const model of models) {
        const { inputSha256, ...scores } = run[model].quality
        cache[inputSha256] = scores
      }
    const path = '../../../README.md'
    const current = readFileSync(local(path), 'utf8')
    const begin = '<!-- livesub-metrics:begin -->',
      end = '<!-- livesub-metrics:end -->'
    assert.ok(
      current.split(begin).length === 2 &&
        current.split(end).length === 2 &&
        current.indexOf(begin) < current.indexOf(end)
    )
    const readme =
      current.split(begin)[0] +
      begin +
      '\n\n' +
      render(runs, false) +
      '\n\n' +
      end +
      current.split(end)[1]
    const files = {
      'results/traces.jsonl': replay([...args[0], '--snapshot']),
      'results/repeat.jsonl': replay([...args[1], '--snapshot']),
      'results/quality.json': fmt(cache),
      'results/summary.json': fmt(runs[0]),
      'results/repeat.json': fmt(runs[1]),
      'results/scorecard.md': card,
      [path]: readme
    }
    for (const [file, body] of Object.entries(files)) {
      if (opt.write) writeFileSync(local(file), body)
      else
        assert.ok(
          existsSync(local(file)) && readFileSync(local(file), 'utf8') === body,
          'Outdated metrics: ' + file
        )
    }
    console.log(
      opt.write ? '已更新评测文件和 README。' : '两轮回放、16 项指标、结果文件和 README 一致。'
    )
  } else process.stdout.write(card)
}
