// Launch via the local Electron CLI after running review.py.
const {app, BrowserWindow} = require('electron')
const fs=require('node:fs')
const {join}=require('node:path')
const assert=require('node:assert/strict')
const wait=ms=>new Promise(ok=>setTimeout(ok,ms))
const label='final'
app.setPath('userData',join(__dirname,'work','review-test-'+label))
async function main(){
 app.dock?.hide()
 const win=new BrowserWindow({show:false,width:1200,height:870,webPreferences:{sandbox:true,contextIsolation:true,backgroundThrottling:false}})
 const wc=win.webContents
 wc.setAudioMuted(true)
 const js=(code)=>wc.executeJavaScript(code,true)
 const errors=[]
 wc.on('console-message',(_e,l,m)=>{if(l>=3) errors.push(m)})
 await win.loadFile(join(__dirname,'work','日语字幕对照.html'))
 async function ready(){
  for(let i=0;i<100;i++){
   if(await js("!$('play').disabled && !audio.error && audio.readyState>=2"))return
   await wait(30)
  }
  throw Error('Audio was not ready '+JSON.stringify(errors))
 }
 await ready()
 const count=await js('list.length')
 assert.equal(count,16)
 for(let i=0;i<count;i++){
  if(i){await js("$('next').click()");await ready()}
  assert.equal(await js('list.selectedIndex'),i)
  assert.ok(await js("cards[1].querySelector('.tag').textContent===entry.version"))
  const ok=await js(`(()=>{for(const p of ['0.8B','2B']){
   model.value=p;model.onchange()
   for(const [i,tr] of entry.tracks[p].entries()){
     const buttons=cards[i].querySelectorAll('.stats button')
     for(const [k,t] of [tr.first,tr.topic].entries()){
       if(buttons[k].disabled!==(t==null))return 'wrong enabled state'
       if(t==null)continue
       buttons[k].click()
       if(Math.abs(audio.currentTime*1000-entry.onset-t)>5||!cards[i].querySelector('.caption').textContent)return ['jump failed',entry.id,p,i,k]
     }
   }
   for(const tr of entry.tracks[p])for(const f of tr.frames){
    if(!f[1])continue
    seek.value=String((Math.round(f[0])+2)/1000);seek.oninput()
    const el=cards[entry.tracks[p].indexOf(tr)].querySelector('.caption')
    if(el.textContent!==f[1] || el.scrollWidth>el.clientWidth+1)return [entry.id,p, f[1],el.textContent]
   }
  }
  return true})()`)
  assert.equal(ok,true,JSON.stringify(ok))
 }
 await js("$('next').click()")
 await ready()
 {
  for(const [id,profile] of [[1972,'2B'],[1799,'0.8B'],[1795,'2B'],[1776,'0.8B'],[1749,'2B']]){
   await js(`document.querySelector('[data-clip="${id}"]').click()`)
   await ready()
   assert.equal(await js("entry.id"),id)
   assert.ok(await js("!$('note').hidden && $('note').textContent.length > 10"))
   assert.equal(await js("model.value"),profile)
   assert.equal(await js("document.querySelector('[aria-pressed=true]').dataset.clip"),String(id))
   assert.equal(await js("cards[1].querySelector('.tag').textContent"),"第八轮")
  }
 }
 const init=await js("audio.currentTime")
 await js("$('rate').value='0.75';$('rate').onchange();$('play').click()")
 await wait(600)
 assert.equal(await js("!audio.paused && audio.playbackRate===0.75"),true)
 assert.ok((await js("audio.currentTime"))>init+.18)
 await js("$('play').click();$('start').click()")
 assert.ok(Math.abs(await js("audio.currentTime")-init)<.02)
 await js("model.value='0.8B';model.onchange();seek.value=(entry.tracks[model.value][1].frames.find(f=>f[1])[0]+50)/1000;seek.oninput()")
 await wait(150)
 for(const [width,height] of [[1200,870],[390,970]]){
  win.setContentSize(width,height)
  await wait(200)
  assert.ok(await js("document.body.scrollWidth<=window.innerWidth"))
  fs.writeFileSync(join(__dirname,'work','player-'+label+'-'+width+'.png'),(await wc.capturePage()).toPNG())
 }
 assert.deepEqual(errors,[])
 console.log('PASS',count,'audio clips, both profiles, all nonempty trace states, navigation, seek, play, pause, speed and layout')
 win.destroy()
}
app.whenReady().then(main).then(()=>app.exit(0)).catch(e=>{console.error(e);app.exit(1)})
