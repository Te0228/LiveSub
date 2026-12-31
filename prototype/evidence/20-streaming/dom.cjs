// Paced IPC into two production Electron builds. Use hidden windows, never the desktop.
const {app,BrowserWindow}=require('electron')
const {resolve}=require('node:path')
const fs=require('node:fs')
const assert=require('node:assert/strict')
const {setTimeout:sleep}=require('node:timers/promises')
const {performance}=require('node:perf_hooks')
const {prepare}=require('../14-metrics/trace.cjs')
const {dataset}=require('./replay.cjs')
const rows=dataset()
const path='results/dom.jsonl'
app.setPath('userData',resolve('work/dom-test'))
async function play({id,profile,events,tag}) {
  const windows=await Promise.all(['work/before-out','../../../out'].map(async dir=>{
    const win=new BrowserWindow({show:false,frame:false,width:556,height:122,transparent:true,
      webPreferences:{preload:resolve(dir,'preload/overlay.js'),contextIsolation:true,sandbox:false,backgroundThrottling:false}})
    await win.loadFile(resolve(dir,'renderer/overlay/index.html'))
    await sleep(200)
    return {win,wc:win.webContents,finish:await prepare(win.webContents)}
  }))
  const origin=performance.now()
  const actual=[]
  for(const e of events){
    await sleep(Math.max(0,origin+e.ms-performance.now()))
    actual.push(+(performance.now()-origin).toFixed(3))
    for(const {wc} of windows)wc.send('caption:update',e)
  }
  // Up to 12 s for the shared trace helper to observe the last clear.
  // An extra passive observation window is independent of the selected policy.
  await sleep(5000)
  const traces=await Promise.all(windows.map(w=>w.finish(origin)))
  for(const w of windows)w.win.destroy()
  return {tag,id,profile,actual,...Object.fromEntries(traces.map(({frames,maxGapMs,syncRttMs},i)=>[
    i?'visible':'index',{maxGapMs,syncRttMs,frames:frames.map(({t,page,text})=>({t,page,text}))}
  ]))}
}
app.on('window-all-closed',()=>{})
app.whenReady().then(async()=>{
  app.dock?.hide()
  const n=fs.existsSync(path)?fs.readFileSync(path,'utf8').trim().split('\n').length:0
  assert.ok(n<rows.length)
  for(let i=n;i<rows.length;i+=8){
    const batch=await Promise.all(rows.slice(i,i+8).map(play))
    fs.appendFileSync(path,batch.map(r=>JSON.stringify(r)+'\n').join(''))
    console.log(new Date().toISOString(),i+batch.length)
  }
  app.exit(0)
}).catch(e=>{console.error(e);app.exit(1)})
