const indexLabels={all:'全部',A:'有信息且相符',B:'仅提示',C:'明显错误',D:'不确定',X:'无首屏'}
const indexHint=$('indexHelp').textContent
let gradeFilter='all'
function refreshIndex(){
  const rows=clips.map((clip,i)=>({clip,i,c:clip.tracks[model.value][1],base:clip.tracks[model.value][0]}))
  const latency=r=>r.c.first??Infinity
  rows.sort((a,b)=>latency(a)-latency(b)||a.i-b.i)
  const onTime=r=>r.c.grade==='A'&&r.c.first>=0&&latency(r)<=500
  const measured=rows.filter(r=>r.c.first!=null)
  $('indexTitle').textContent=entry.version+'　·　'+model.value+'　·　毫秒'
  $('indexStats').textContent='首显 P50 '+(measured[Math.ceil(measured.length/2)-1]?.c.first??'—')+' ms　｜　半秒内出现正确信息 '+rows.filter(onTime).length+' / '+rows.length
  const counts=g=>rows.filter(r=>g==='all'||r.c.grade===g)
  if(!counts(gradeFilter).length)gradeFilter='all'
  $('filters').replaceChildren()
  $('samples').replaceChildren()
  $('indexHelp').textContent=indexHint
  for(const [g,name] of Object.entries(indexLabels)){
    const n=counts(g).length
    if(!n)continue
    const b=document.createElement('button')
    b.textContent=name+' '+n
    b.dataset.grade=g
    b.setAttribute('aria-pressed',String(gradeFilter===g))
    b.onclick=()=>{gradeFilter=g;refreshIndex();$('filters').querySelector('[aria-pressed=true]').focus({preventScroll:true})}
    $('filters').append(b)
  }
  for(const {clip,i,c,base} of counts(gradeFilter)){
    const b=document.createElement('button')
    const time=document.createElement('small')
    b.dataset.grade=c.grade
    b.dataset.index=i
    b.textContent=clip.id
    time.textContent=c.first??'—'
    b.append(time)
    b.setAttribute('aria-pressed',String(clip.id===entry.id))
    const desc=clip.id+' · '+indexLabels[c.grade]+'　'+(c.screen||'未显示')+'　｜　第七版 '+(base.first??'—')+' ms → 候选 '+(c.first??'—')+' ms'
    b.setAttribute('aria-label',desc)
    b.onmouseenter=b.onfocus=()=>{$('indexHelp').textContent=desc}
    b.onmouseleave=b.onblur=()=>{$('indexHelp').textContent=indexHint}
    b.onclick=()=>{list.selectedIndex=i;openClip();$('indexHelp').textContent=desc}
    $('samples').append(b)
  }
}
