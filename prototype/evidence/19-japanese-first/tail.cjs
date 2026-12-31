// Replay identical saved translation events in two real overlays.
// This diagnostic measures presentation only. No ASR or LLM runs here.
const {app,BrowserWindow}=require('electron')
const {resolve}=require('node:path')
const fs=require('node:fs')
const assert=require('node:assert/strict')
const sleep=ms=>new Promise(res=>setTimeout(res,ms))
const {performance}=require('node:perf_hooks')
const {prepare}=require('../14-metrics/trace.cjs')
const output=process.argv[2]
const installed=process.argv[3]==='built'
app.setPath('userData',resolve('work/tail-test-'+output))
const base=resolve('work/before-tail/renderer/overlay/index.html')
const after=resolve(installed?'../../../out/renderer/overlay/index.html':'work/tail-build/overlay/index.html')
async function render(row){
  const windows=await Promise.all([base,after].map(async file=>{
    const win=new BrowserWindow({show:false,frame:false,width:556,height:122,transparent:true,
      webPreferences:{preload:resolve('../../../out/preload/overlay.js'),contextIsolation:true,sandbox:false,backgroundThrottling:false}})
    await win.loadFile(file)
    await sleep(200)
    return {win,wc:win.webContents,finish:await prepare(win.webContents)}
  }))
  const origin=performance.now()
  for(const e of row.events){
    await sleep(Math.max(0,origin+e.ms-performance.now()))
    for(const {wc} of windows)wc.send('caption:update',e)
    if(row.id===1898&&e.translated.includes('撒谎')&&!e.isFinal){
      setTimeout(()=>void windows[1].wc.capturePage().then(s=>fs.writeFileSync('work/'+output+'-predicate.png',s.toPNG())),150)
    }
  }
  const [a,b]=await Promise.all(windows.map(w=>w.finish(origin)))
  for(const w of windows)w.win.destroy()
  for(const trace of [a,b]) for(const f of trace.frames){
    if(!f.box)continue
    const [x,y,w,h]=f.box
    assert.ok(x>=0&&y>=0&&x+w<=556.5&&y+h<=122.5,JSON.stringify(f))
  }
  return {id:row.id,profile:row.profile,old:a,new:b}
}
app.whenReady().then(async()=>{
  app.dock?.hide()
  const cases=[['names-whole11','2B',1898],['whole-pilot10','0.8B',1866],['whole-pilot10','2B',1866]]
  const rows=cases.map(([tag,p,id])=>fs.readFileSync('results/'+tag+'-'+p+'.jsonl','utf8').trim().split('\n').map(JSON.parse).find(r=>r.id===id))
  const data=await Promise.all(rows.map(render))
  for(const d of data)console.log(d.id,d.profile,d.old.frames.length,d.new.frames.length,d.old.maxGapMs,d.new.maxGapMs)
  fs.writeFileSync('results/'+output+'.json',JSON.stringify(data,null,2)+'\n',{flag:'wx'})
  app.exit(0)
}).catch(e=>{console.error(e);app.exit(1)})
