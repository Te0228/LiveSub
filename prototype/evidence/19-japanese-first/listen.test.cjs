// Launch via the local Electron CLI after running listen.py.
const {app, BrowserWindow} = require('electron')
const fs=require('node:fs')
const {join}=require('node:path')
const assert=require('node:assert/strict')
const wait=ms=>new Promise(ok=>setTimeout(ok,ms))
const label=process.argv[2]||'test'
app.setPath('userData',join(__dirname,'work','review-test-'+label))
async function main(){
 app.dock?.hide()
 const win=new BrowserWindow({show:false,width:1200,height:870,webPreferences:{sandbox:true,contextIsolation:true,backgroundThrottling:false}})
 const wc=win.webContents
 wc.setAudioMuted(true)
 const js=(code)=>wc.executeJavaScript(code,true).catch(error=>{console.error('Renderer script:',code.slice(0,200),errors);throw error})
 const errors=[]
 wc.on('console-message',(_e,l,m)=>{if(l>=3) errors.push(m)})
 await win.loadFile(join(__dirname,'work',label==='cases'?'句尾与纠错对照.html':label==='whole'?'日语整段对照.html':'日语首显对照-'+label+'.html'))
 async function ready(){
  for(let i=0;i<100;i++){
   if(await js("!$('play').disabled && !audio.error && audio.readyState>=2"))return
   await wait(30)
  }
  throw Error('Audio was not ready '+JSON.stringify(errors))
 }
 await ready()
 const count=await js('list.length')
 assert.equal(count,label==='cases'?2:['next','unheard','current','pilot13','pilot14'].includes(label)?32:label==='whole'?3:16)
 for(let i=0;i<count;i++){
  if(i){await js("$('next').click()");await ready()}
  assert.equal(await js('list.selectedIndex'),i)
  assert.ok(await js("cards[1].querySelector('.tag').textContent===entry.version"))
  const ok=await js(`(()=>{for(const p of ['0.8B','2B']){
   model.value=p;model.onchange()
   if($('judgment')){
     const tracks=entry.tracks[p]
     if(tracks.some((tr,i)=>$(i?'recent':'old').textContent!==tr.review || !tr.review))return 'wrong review'
   }
   for(const [i,tr] of entry.tracks[p].entries()){
     const buttons=cards[i].querySelectorAll('.stats button')
     for(const [k,t] of (entry.focus?[tr.first,tr.topic]:[tr.first]).entries()){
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
 if (['next','current','pilot13','pilot14'].includes(label)) {
   for(const profile of ['0.8B','2B']) {
     const ok=await js(`(()=>{
       model.value='${profile}';model.onchange()
       const all=clips.map(c=>c.tracks[model.value][1])
       const filters=[...$('filters').children].map(b=>b.dataset.grade)
       for(const g of filters) {
         $('filters').querySelector('[data-grade="'+g+'"]').click()
         const items=[...$('samples').children]
         if(items.length!==all.filter(t=>g==='all'||g===t.grade).length)return 'bad count'
         if(items.some((b,i)=>i&&((all[+b.dataset.index].first??Infinity)<(all[+items[i-1].dataset.index].first??Infinity))))return 'bad order'
         for(const b of items)if(g!=='all'&&all[+b.dataset.index].grade!==g)return 'bad grade'
       }
       $('filters').querySelector('[data-grade="all"]').click()
       const target=$('samples').lastElementChild
       target.click()
       return +target.dataset.index===list.selectedIndex&&entry===clips[list.selectedIndex]
     })()`)
     assert.equal(ok,true)
     await ready()
   }
   await js('list.selectedIndex=0;openClip()')
   await ready()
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
