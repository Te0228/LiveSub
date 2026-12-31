const {app,BrowserWindow}=require('electron')
const {readFileSync}=require('node:fs')
const {join}=require('node:path')
const assert=require('node:assert/strict')
const rows=readFileSync('results/input-study13.jsonl','utf8').trim().split('\n').map(JSON.parse)
const refs=readFileSync('../16-japanese/results/references.jsonl','utf8').trim().split('\n').map(JSON.parse)
app.setPath('userData',join(__dirname,'work','input-review-check'))
async function main(){
  app.dock?.hide()
  const win=new BrowserWindow({show:false,width:1100,height:820,webPreferences:{sandbox:true,backgroundThrottling:false,contextIsolation:true}})
  const wc=win.webContents
  wc.setAudioMuted(true)
  const js=code=>wc.executeJavaScript(code,true)
  const errors=[]
  wc.on('console-message',(_e,l,m)=>{if(l>=3)errors.push(m)})
  await win.loadFile(join(__dirname,'work','日语原稿与识别稿对照.html'))
  assert.equal(await js('pick.length'),32)
  for(let i=0;i<32;i++){
    const duration=await js(`(async()=>{
        if(${i})document.querySelector('#next').click()
        for(let n=0;n<100&&audio.readyState<2;n++)await new Promise(r=>setTimeout(r,20))
        if(audio.error||audio.readyState<2) throw Error('bad audio '+pick.selectedIndex)
        audio.currentTime=.2
        return audio.duration*1000
    })()`)
    const k=rows[i].id
    assert.ok(Math.abs(duration-require('./results/next-wav.json')[i].durationMs)<1)
    for(const p of ['0.8B','2B']){
      const r=rows.find(x=>x.id===k&&x.profile===p)
      const view=await js(`(()=>{
        profile.value='${p}';profile.onchange()
        const read=cls=>Array.from(document.querySelectorAll(cls)).map(e=>e.textContent)
        return [pick.selectedIndex,read('.ja'),read('.out'),read('#reference p')[0],audio.currentTime]
      })()`)
      assert.deepEqual(view.slice(0,4),[i,[r.recognized,r.provided],
        [r.recognizedTranslation.text,r.providedTranslation.text].map(x=>x||'未显示中文，译文未通过校验。'),
        refs.find(x=>x.id===k).zh])
      assert.ok(Math.abs(view[4]-.2)<.02)
    }
  }
  win.setContentSize(360,780)
  assert.ok(await js(`(async()=>{
    await new Promise(r=>setTimeout(r,100))
    await audio.play();await new Promise(r=>setTimeout(r,220));audio.pause()
    if(audio.currentTime<.25)return false
    for(const b of document.querySelectorAll('[data-id]')){
      b.click()
      if(Number(b.dataset.id)!==corpus[pick.selectedIndex].id||document.body.scrollWidth>innerWidth)return false
    }
    return innerWidth===360
  })()`))
  assert.deepEqual(errors,[])
  console.log('PASS 32 recordings, 128 translations, Japanese texts, references, seek continuity, playback and 360 px layout')
  win.destroy()
}
app.whenReady().then(main).then(()=>app.quit()).catch(e=>{console.error(e);app.exit(1)})
