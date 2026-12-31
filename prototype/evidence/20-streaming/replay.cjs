// Deterministic event-time replay. Only rendering and scheduling are simulated.
// Same JSX, update handler, layout effect and page timer as the packaged app.
const fs = require('node:fs')
const assert = require('node:assert/strict')
const ts = require('typescript')
const {load} = require('../13-ready/load.cjs')
const pages = load('../renderer/overlay/pages')
const source = fs.readFileSync('../../../src/renderer/overlay/Overlay.tsx','utf8')
const bind = 'const corrected = correctedCaptionPage(page, lines, previous)'
assert.equal(source.split(bind).length, 2)
const variants = {}
for (const [name, code] of Object.entries({
  index:'page', restart:'0', visible:'correctedCaptionPage(page, lines, previous)',
  textOnly:'textOnly(page, lines, previous)', reset:'reset(page, lines, previous)'
})) {
  const {outputText} = ts.transpileModule(source.replace(bind, 'const corrected = ' + code), {
    compilerOptions: {target:ts.ScriptTarget.ES2022, module:ts.ModuleKind.CommonJS, jsx:ts.JsxEmit.ReactJSX}
  })
  variants[name] = new Function('require','exports','window','performance','reset','textOnly',outputText)
}
const plain = s => s.replace(/\s+/gu,'').replace(/(?<!\p{N})[，。](?!\p{N})|[！？、；!?;]/gu,'')
function textOnly(page, lines, previous) {
  const old = previous.map(plain).join('')
  let prefix = ''
  for(let i=0;i<Math.min(page, lines.length-1);i++){
    prefix += plain(lines[i])
    if(!old.startsWith(prefix)) return i
  }
  return Math.min(page, lines.length-1)
}
// A segment-level reset proxy, not the original scrolling system.
function reset(page, lines, previous) {
  const p = Math.min(page, lines.length-1)
  return previous.slice(0,p).map(plain).join('') === lines.slice(0,p).map(plain).join('') ? p : 0
}
function lcp(x,y) {
  let i=0
  while(i<x.length && x[i]===y[i])i++
  return x.slice(0,i)
}
function* select(events, policy) {
  const states = new Map()
  for(const e of events) {
    if(e.isFinal || !e.translated) { yield e; continue }
    let text = e.translated
    if(policy === 'la2'){
      const [last,committed] = states.get(e.segment) ?? ['','']
      const prefix = lcp(last,text)
      text = prefix.startsWith(committed) ? prefix : committed
      states.set(e.segment,[e.translated,text])
    } else if(policy.startsWith('mask')) text = Array.from(text).slice(0,-Number(policy.slice(4))).join('')
    if(text.trim())yield {...e,translated:text}
  }
}
function replay(events, mode, policy='raw'){
  let update, timer, layout, mount, cursor, row, now=0
  const slots=[], frames=[], noop=()=>{}
  const hooks={
    useRef:initial=>slots[cursor++]??={current:initial},
    useState(initial){const ref=hooks.useRef(initial);return [ref.current,value=>{ref.current=value;row=value}]},
    useEffect:fn=>{mount=fn}, useLayoutEffect:fn=>{layout=fn}
  }
  const window={
    api:{onCaptionUpdate:fn=>{update=fn},onEnglish:noop,control:noop},
    addEventListener:noop, setTimeout:(fn,ms)=>timer={fn,at:now+Math.max(0,ms)}, clearTimeout:()=>{timer=undefined}
  }
  const deps={react:hooks,'react/jsx-runtime':require('react/jsx-runtime'),'./pages':pages,'./overlay.css':{}}
  const out={}
  variants[mode](k=>deps[k], out, window, {now:()=>now},reset,textOnly)
  function commit(){
    cursor=0
    out.default()
    layout()
    const old=frames.at(-1)
    const {segment, page, text, isFinal}=row??{}
    if(segment!==old?.segment || page!==old?.page || text!==old?.text || isFinal!==old?.isFinal)
      frames.push({t:now,segment,page,text,isFinal})
  }
  commit()
  mount()
  function advance(to) {
    while(timer && timer.at<=to){
      const next=timer
      timer=undefined
      now=next.at
      next.fn()
      commit()
    }
  }
  for(const event of select(events,policy)){
    assert.ok(event.ms>=now)
    advance(event.ms)
    now=event.ms
    update(event)
    commit()
  }
  advance(Infinity)
  return frames
}
function dataset() {
  const rows=[]
  for(const [dir,tags] of [
    ['17-japanese-speed',['speed06','validation06']],
    ['18-japanese-latency',['round03','fresh-final']],
    ['19-japanese-first',['whole-pilot10','names-whole12','fullmodal14']]
  ])for(const tag of tags) for(const profile of ['0.8B','2B']){
    const file='../'+dir+'/results/'+tag+'-'+profile+'.jsonl'
    for(const r of fs.readFileSync(file,'utf8').trim().split('\n').map(JSON.parse)){
      assert.equal(r.profile,profile)
      assert.ok(r.events.every(e=>e.sourceLanguage==='ja'))
      rows.push({tag,profile,id:r.id,events:r.events})
    }
  }
  assert.equal(rows.length,76)
  assert.equal(new Set(rows.map(r=>r.id)).size,38)
  return rows
}
module.exports={dataset,replay,plain,pages,lcp,select}
