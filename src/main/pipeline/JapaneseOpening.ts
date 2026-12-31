import { extendsLoan, lexicalOpening, modifierOpening, isAttribute, termOpening } from './JapaneseWords'

// Closed grammatical classes can be translated before the verb. These are
// replaceable captions, never assertions about the rest of the utterance.
const locations = new Map([
  ['ここ', '这里'],
  ['そこ', '那里'],
  ['あそこ', '那边'],
  ['どこ', '哪里']
])
const demonstratives = new Map([
  ['こ', '这样'],
  ['そ', '那样'],
  ['あ', '那样'],
  ['ど', '怎样']
])
const persons = new Map([
  ['私', '我'], ['わたし', '我'], ['僕', '我'], ['ぼく', '我'], ['俺', '我'],
  ['あなた', '你'], ['彼', '他'], ['彼女', '她'], ['皆さん', '大家']
])
const timeUnits = new Map([
  ['秒', '秒'], ['分間', '分钟'], ['時間', '小时'], ['晩', '晚'], ['日間', '天'],
  ['週間', '周'], ['か月', '个月'], ['ヶ月', '个月'], ['年間', '年']
])

// Use only the lexical (numeric:auto) forms from the local ICU data. A lone
// numeral never supplies its own unit or an assumed relationship to today.
const relative = new Map([
  ['今では', '如今'], ['当時は', '当时'], ['その後に', '随后'], ['後に', '后来'],
  ['最近', '最近'], ['今後', '今后'], ['これまでに', '截至目前'], ['年々', '逐年'],
  ['今朝', '今天早上'], ['今晩', '今晚'], ['今夜', '今晚'], ['昨夜', '昨晚'],
  ['昨晩', '昨晚'], ['本日', '今天'], ['先日', '前几天'], ['毎日', '每天'],
  ['毎週', '每周'], ['毎月', '每月'], ['毎年', '每年'], ['去年', '去年'],
  ['翌日', '第二天'], ['翌年', '次年'], ['先ほど', '刚才'], ['現在', '目前']
])
const ja = new Intl.RelativeTimeFormat('ja', { numeric: 'auto' })
const zh = new Intl.RelativeTimeFormat('zh-Hans', { numeric: 'auto' })
for (const unit of ['day', 'week', 'month', 'year'] as const) {
  for (const n of [-2, -1, 0, 1, 2]) {
    const from = ja.format(n, unit)
    const to = zh.format(n, unit)
    if (/^[一-鿿]{2,}$/.test(from) && /^[一-鿿]{2,}$/.test(to)) relative.set(from, to)
  }
}

// Frequent written abbreviations are not the names returned by Intl.DisplayNames.
const countries = new Map([
  ['米国', '美国'], ['英国', '英国'], ['中国', '中国'], ['日本', '日本'], ['韓国', '韩国'],
  ['台湾', '台湾'], ['香港', '香港'], ['北朝鮮', '朝鲜'], ['豪州', '澳大利亚'],
  ['欧州', '欧洲'], ['欧米', '欧美'], ['中東', '中东'], ['中南米', '拉丁美洲'],
  ['東南アジア', '东南亚'], ['北米', '北美'], ['南米', '南美']
])

// Standalone deictics are easily confused with the beginning of another
// word. Wait one more read here. A bare attributive この/その is not a noun.
const shortWords = new Map([
  ['これ', '这个'], ['それ', '那个'], ['ここ', '这里'], ['そこ', '那里'],
  ['まず', '首先'], ['次は', '接下来'], ['では次に', '接下来']
])

const discourse = new Map([
  ['我々', '我们'], ['我われ', '我们'], ['皆様', '各位'], ['みなさん', '大家'],
  ['それにより', '由此'], ['これにより', '由此'], ['これによって', '由此'],
  ['その一方で', '另一方面'], ['これに対し', '相比之下'], ['一方では', '另一方面'],
  ['ところで', '话说回来'], ['むしろ', '倒是'], ['同時に', '同时'], ['ただし', '不过'],
  ['また一方で', '另一方面'], ['および', '以及'], ['またしても', '再次'],
  ['そのために', '为此'], ['その後も', '之后仍然'], ['その前に', '在那之前'],
  ['ちなみに', '顺便一提'], ['いわゆる', '所谓'], ['要するに', '总之'], ['もちろん', '当然'],
  ['とりわけ', '尤其'], ['具体的には', '具体而言'], ['続いて', '接着'], ['どうやら', '看来'],
  ['幸い', '幸好'], ['幸いにも', '幸好'], ['残念', '遗憾'], ['残念ながら', '遗憾的是'],
  ['もともと', '原本'], ['元々', '原本'], ['以前は', '以前'], ['当初', '当初'],
  ['しばしば', '经常'], ['まもなく', '不久'], ['現在の', '目前的'],
  ['最初', '最初'], ['最後', '最后'], ['最新', '最新'], ['最初の', '最初的'], ['最後の', '最后的'],
  ['最新の', '最新的'], ['初めて', '首次'], ['再び', '再次'], ['初めに', '首先'],
  ['このほかにも', '此外'], ['このほか', '此外'], ['ほかにも', '此外'],
  ['なかでも', '其中'], ['中でも', '其中'], ['主に', '主要'], ['それ以外', '除此之外'],
  ['これら', '这些'], ['それら', '那些'], ['多くの', '许多'], ['いくつかの', '一些'],
  ['いくつもの', '许多'], ['数多くの', '许多'], ['すべての', '所有'], ['全ての', '所有'],
  ['それぞれ', '各自'], ['ほとんどの', '大多数'], ['一部の', '部分'], ['別の', '别的'],
  ['様々な', '各种'], ['さまざまな', '各种'], ['他の', '其他'], ['ほかの', '其他'],
  ['およそ', '大约'], ['少なくとも', '至少'], ['おそらく', '可能'], ['このよう', '这样'],
  ['そのよう', '那样'], ['あのよう', '那样'], ['どのよう', '怎样'], ['その結果', '结果'],
  ['しかし', '但是'], ['ところが', '然而'], ['したがって', '因此'], ['そのため', '因此'],
  ['一方', '另一方面'], ['いっぽう', '另一方面'], ['つまり', '也就是说'], ['例えば', '例如'], ['たとえば', '例如'],
  ['このように', '这样'], ['それでも', '即便如此'], ['さらに', '此外'], ['または', '或者'],
  ['そして', '然后'], ['一方で', '另一方面'], ['特に', '尤其'], ['実に', '实在'],
  ['実際に', '实际上'], ['実際は', '实际上'], ['実は', '其实'], ['一般に', '通常'],
  ['最初に', '首先'], ['最後に', '最后'], ['すでに', '已经'], ['すなわち', '也就是'],
  ['まずは', '首先'], ['次に', '接下来'], ['なぜなら', '因为'], ['その後', '之后'],
  ['これまで', '迄今为止'], ['これから', '接下来'], ['この時', '这时'], ['その時', '那时'],
  ['もちろんのこと', '当然'], ['言うまでもなく', '不用说'], ['言うまでもない', '不言而喻'],
  ['いうまでもなく', '不用说'], ['いうまでもない', '不言而喻'],
  ['この場合', '这种情况下'], ['その場合', '那种情况下'], ['このため', '因此']
])

function calendarDate(source: string): string | undefined {
  const match = /^([12][0-9]{3})年(0?[1-9]|1[0-2])月(?:(0?[1-9]|[12][0-9]|3[01])日)?(?:に|は|の)?$/.exec(source)
  if (!match) return
  const [, year, month, day] = match
  if (day && Number(day) > new Date(Date.UTC(+year, +month, 0)).getUTCDate()) return
  return year + '年' + month + '月' + (day ? day + '日' : '')
}

// Repeated syllables are particularly ambiguous before the next word
// (また / または / またがる). Only a long unchanged reading can stand alone.
export function sustainedOpening(source: string, repeats: number): string | undefined {
  if (source === 'また' && repeats >= 10) return '另外'
}

export function japaneseOpening(source: string): string | undefined {
  const count = /^([1-9][0-9]{0,5})(?:ある|いる)$/.exec(source)
  if (count) return '共有' + count[1]
  const gloss = lexicalOpening(source) ?? modifierOpening(source) ?? termOpening(source)
  if (gloss) return gloss
  if (shortWords.has(source)) return shortWords.get(source)
  const place = countries.get(source.replace(/[のがはをにへ]$/, ''))
  if (place) return place
  if (discourse.has(source)) return discourse.get(source)
  const when = relative.get(source) ?? relative.get(source.replace(/[はのにがも]$/, ''))
  if (when) return when
  if (/^[12][0-9]{3}年.*月/.test(source)) return calendarDate(source)
  const decade = /^([12][0-9]{2}0)年代(?:は|に|の)?$/.exec(source)
  if (decade) return decade[1] + '年代'
  const century = /^([1-9]|[1-9][0-9])世紀(?:は|に|の)?$/.exec(source)
  if (century) return century[1] + '世纪'
  const object = /^(これ|それ|あれ|どれ)(?:は|が|を|も)$/.exec(source)
  if (object) return object[1] === 'これ' ? '这个' : object[1] === 'どれ' ? '哪个' : '那个'
  // Both 曜 and 曜日 mark a weekday in speech. Require the marker,
  // never translate a single kanji such as 火 or 水 as a day.
  const day = /^([月火水木金土日])曜日?(?:は|の|に|が|を)?$/.exec(source)
  if (day) return '周' + '一二三四五六日'['月火水木金土日'.indexOf(day[1])]
  const location = /^(ここ|そこ|あそこ|どこ)(?:は|が|に|で|から|まで|を)$/.exec(source)
  if (location) {
    const word = locations.get(location[1])!
    if (source.endsWith('から')) return '从' + word
    if (source.endsWith('まで')) return '到' + word
    return word
  }
  const modifier = /^([こそあど])のような$/.exec(source)
  if (modifier) return demonstratives.get(modifier[1])! + '的'
  const person = /^(.+?)(たち|達|ら)?(?:は|が|の)?$/.exec(source)
  if (person && persons.has(person[1])) {
    if (person[1] === '皆さん' && person[2]) return
    const word = persons.get(person[1])! + (person[2] ? '们' : '')
    if (source.endsWith('の')) return word + '的'
    return word.length > 1 ? word : undefined
  }
  // Do not predict the quantity, polarity, or a verb. A complete counter
  // must follow a bounded integer. Exclude calendar dates and ambiguous 分.
  const duration = /^([一二三四五六七八九十]|[1-9][0-9]{0,2})(秒|分間|時間|晩|日間|週間|か月|ヶ月|年間)(?:で|に|は|を|も)?$/.exec(source)
  if (duration) {
    const count = duration[1] === '二' ? '两' : duration[1]
    return count + timeUnits.get(duration[2])
  }
  const year = /^([12][0-9]{3})年(以降|以前|以来|から|まで|には|に|は)$/.exec(source)
  if (year) {
    const date = year[1] + '年'
    if (year[2] === '以来') return date + '以来'
    if (year[2] === '以降') return '从' + date + '起'
    if (year[2] === '以前') return date + '以前'
    if (year[2] === 'から') return '从' + date
    if (year[2] === 'まで') return '到' + date
    return date
  }
}

// Separate a complete date from a following noun. Translating a topic
// marked は as a sentence can lead the model to invent the missing verb.
export function datedTopic(source: string) {
  const parts = /^([12][0-9]{3}年(?:以降|以前|以来|から|まで|には|に|は))([一-鿿]{2,6})(?:は|が)?$/.exec(source)
  if (!parts || /[一二三四五六七八九十百千万億兆零〇]/.test(parts[2])) return
  const date = japaneseOpening(parts[1])
  if (date) return { date, noun: parts[2] }
}

// Preserve the quantity when a longer noun is still oscillating. Require
// the existential and evidence of a following noun on both reads: あるいは
// means "or", not a count. Neither a unit nor the object is inferred.
export function confirmedCount(previous: string, current: string): string {
  const head = /^([1-9][0-9]{0,5}(?:ある|いる))(?=[一-鿿ァ-ヶ])/
  const count = head.exec(previous)?.[1]
  return count && count === head.exec(current)?.[1] ? count : ''
}

export function agreedOpening(previous: string, current: string, repeats = 2): string {
  if (/^[0-9]/.test(previous)) {
    const count = confirmedCount(previous, current)
    if (count) return count
    if (/^[0-9]+(?:ある|いる)$/.test(previous)) return ''
  }
  if (previous.length < 2 || previous.length > 12 || !current.startsWith(previous)) return ''
  // Do not label a growing place name or a connective as a completed word.
  if (extendsLoan(previous, current)) return ''
  if (countries.has(previous) && /^[一-鿿ァ-ヶー]/.test(current.slice(previous.length))) return ''
  if (previous === current && sustainedOpening(current, repeats)) return current
  // Revisit bare adjectives that compete with acoustically similar
  // numerals. Require a following noun or at least four identical reads.
  if (isAttribute(previous) && repeats < 4 && !/^[一-鿿ァ-ヶ]/.test(current.slice(previous.length))) return ''
  if (previous === '一方' && (repeats < 3 || previous !== current)) return ''
  const minReads = previous === 'まず' ? 5 : 3
  if (shortWords.has(previous) && (repeats < minReads || previous !== current)) return ''
  return japaneseOpening(previous) ? previous : ''
}

// Keep an explicit, unambiguous weekday consistent with the full source.
// Do not add an omitted day, infer a relative date or reorder a list.
export function alignWeekday(source: string, translation: string): string {
  if (!source.includes('曜')) return translation
  const dates = source.match(/[月火水木金土日]曜日?/gu)
  if (dates?.length !== 1 || /(?:昨日|明日|翌日|前日|来週|今週|先週|週末|[一二三四五六七0-9]日後)/.test(source))
    return translation
  if (/(?:今天|昨天|明天|后天|下周|上周|本周|周末|星期[一二三四五六日天]和)/.test(translation)) return translation
  const days = translation.match(/(?:星期|礼拜|周)[一二三四五六日天]|[月火水木金土日]曜日?/gu)
  if (days?.length !== 1) return translation
  const expected = japaneseOpening(dates[0])!
  const actual = days[0]
  if (actual.includes('曜')) return translation.replace(actual, expected)
  if (actual.endsWith(expected[1]) || (expected === '周日' && actual.endsWith('天')))
    return translation
  // Do not change durations such as “每周一天” or “一周三次”.
  if (/(?:每|一|两|[0-9])周|周[一二三四五六](?:个|天|日|次|小时|周)/.test(translation)) return translation
  return translation.replace(actual, actual.slice(0, -1) + expected[1])
}
