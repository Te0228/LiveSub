"""Offline audio review of complete recordings. No synthesized text or speech."""
from measure import first,results,prior,root,profiles
from review import audio_file,read_samples
import json
import subprocess

def samples():
    inputs={r['id']:r for r in json.loads((results/'next-wav.json').read_text())}
    refs={r['id']:r for r in map(json.loads,(root.parent/'16-japanese/results/references.jsonl').read_text().splitlines())}
    onset={r['id']:r['vad'] for r in json.loads((results/'next-onset.json').read_text())}
    data=[]
    for i,(key,focus) in enumerate([(1898,'撒谎'),(2006,'钙')]):
        clip=dict(id=key,onset=onset[key],focus=focus,group='整段',version='短句尾同屏 · pilot12',
                  ja=refs[key]['ja'],zh=refs[key]['zh'],stop=0,tracks={})
        for p in profiles:
            tracks=[]
            for n in [11,12]:
                row=json.loads((results/f'names-whole{n}-{p}.jsonl').read_text().splitlines()[i])
                assert row['id']==key and row['profile']==p and row['durationMs']==inputs[key]['durationMs']
                trace=row['trace']
                clip['stop']=max(clip['stop'],trace['stopMs'])
                lead=first(row)
                frames=[[f['t'],f['text']] for f in trace['frames']]
                topic=next((round(ms-onset[key]) for ms,t in frames if focus in t),None)
                tracks.append(dict(frames=frames,first=round(lead['t']-onset[key]),topic=topic,end=trace['stopMs']))
            clip['tracks'][p]=tracks
        clip['path']=inputs[key]['audio']
        data.append(clip)
    return data

def generate():
    clips=samples()
    # The raw DOM trace stores full text. Recreate line breaks for joined tails
    # using the exact same renderer function, without modifying the transcript.
    js="""const {pages,joinedEnding}=require('../../../src/renderer/overlay/pages.ts')
const values=JSON.parse(require('fs').readFileSync(0,'utf8'))
console.log(JSON.stringify(values.map(x=>joinedEnding(x,pages(x),true))))"""
    for entry in clips:
        entry['audio'],entry['peaks']=audio_file(read_samples(root/'work/next'/entry.pop('path')),entry['stop']+150)
        for tracks in entry['tracks'].values():
            frames=tracks[1]['frames']
            cuts=json.loads(subprocess.check_output(['node','-e',js],input=json.dumps([f[1] for f in frames]).encode(),cwd=root))
            for f,cut in zip(frames,cuts,strict=True):f.append(cut)
    html=(prior/'review.html').read_text()
    def section(a,b,body):
        start=html.index(a)
        return html[:start]+body+html[html.index(b,start):]
    html=section('<span>定位案例','</div>','''<span>整段实录</span>
<button data-clip="1898" data-model="2B">句尾有没有漏掉 · 撒谎</button>
<button data-clip="2006" data-model="0.8B">同音词如何纠正 · 钙</button>''')
    html=section('  const notes={',"  $('note').hidden",'''  const notes={
    1898:'注意首屏是否出现人名，接着看“撒谎”有没有显示。后半段还会出现次序和主语错误。',
    2006:'原声说的是钙和钾。比较第一个汉字“钙”和首次出现两个汉字的时间，留意短暂的误听。'
  }
  for(const c of cards)c.querySelectorAll('.stats button')[1].firstChild.textContent='“'+entry.focus+'”'
''')
    html=section('    if (caption.textContent!==','  })\n  seek.value','''    const text=t>track[i].end?'记录结束':state?.[1]??''
    if (caption.textContent!==text){
      const cut=state?.[2]
      if (cut && t<=track[i].end){
        const a=document.createElement('span'),b=document.createElement('span')
        a.textContent=text.slice(0,cut)
        b.textContent=text.slice(cut)
        caption.replaceChildren(a,b)
      } else caption.textContent=text
    }
''')
    html=section('<footer>','语料来自','''<footer>两侧是同一原声的两次独立回放。点击时间跳到对应字幕。首显按首次至少两个汉字计算，关键词按实际画面首次包含该词计算。时间从估计开口算起。字幕内容来自浮窗记录，网页按视窗重新排版。两次模型输出可能不同。<br>''')
    html=html.replace('第七轮','原分页 · pilot11').replace('第八轮','短句尾同屏 · pilot12').replace('16 段原声回放','2 段完整回放')
    html=html.replace('日语开口后，中文何时出现？','关键的句尾，能看到吗？').replace('option value="2B"','option selected value="2B"')
    html=html.replace('</style>','.caption > span{display:block}</style>')
    output=root/'work/句尾与纠错对照.html'
    output.write_text(html.replace('/* RECORDINGS */',json.dumps(clips,ensure_ascii=False,separators=(',',':'))[1:-1].replace('<',r'\u003c')))
    print(output,output.stat().st_size)
if __name__=='__main__':generate()
