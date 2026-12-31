"""Build an offline listening aid, keeping each track's measured end explicit."""
import json
import sys
from measure import root, prior, results, groups, profiles, evaluate
from review import audio_file, read_samples


def clip_audio(path, stop_ms):
    return audio_file(read_samples(path)[:int(stop_ms * 16)],stop_ms)


def generate(group, label):
    refs = root.parent/'16-japanese/work/corpus'
    manifest = {row['id']:row for row in map(json.loads,(refs/'manifest.jsonl').read_text().splitlines())}
    audio_root = refs
    if group in ('unheard','next'):
        if group=='unheard':
            from unseen_score import install
        else:
            from followup import prepare as install
        audio_root = root/'work'/group
        records=install()
        groups[group]=[row['id'] for row in records]
        for row in records:
            manifest[row['id']]['audio'] = row['audio']
    full = group=='whole'
    baseline = 'eight' if full else 'seven'
    if full:
        groups[group] = [int(k) for k in json.loads((root/'topics.json').read_text())]
        data = {tag:json.loads((results/f'whole-{tag}.json').read_text()) for tag in [baseline,label]}
    else:
        data = evaluate(group,label)
    source = 'test' if full else group
    offsets = {row['id']:row['vad'] for row in json.loads((results/f'{source}-onset.json').read_text())}
    grades = {}
    ratings = {}
    if group in ('unheard','next'):
        from screen_review import meanings
        files = [results/'reviews.jsonl'] if group=='unheard' else []
        if group=='next' or label!='pilot08':
            files.append(results/f'review-{group}-{label}.jsonl')
        for file in files:
            for row in map(json.loads,file.read_text().splitlines()):
                key=(row['id'],row['screen'])
                grades[key]=row['grade']
                ratings[key]=meanings[row['grade']]+' · '+row['reason']
    clips = []
    for index, key in enumerate(groups[group]):
        item = manifest[key]
        clip = dict(id=key, group={'test':'第一组', 'reserve':'第二组', 'unheard':'第三组','next':'第四组','whole':'整段'}[group], onset=offsets[key],
                    version='第九轮 · '+label, ja=item['ja'], zh=item['zh'], stop=0, tracks={})
        for profile in profiles:
            tracks = []
            for name in (baseline,label):
                row = json.loads((results/f'{group}-{name}-{profile}.jsonl').read_text().splitlines()[index])
                assert row['id']==key
                trace = row['trace']
                clip['stop'] = max(clip['stop'], trace['stopMs'])
                frames = [[f['t'],f['text']] for f in trace['frames']]
                if full:
                    report = next(s for s in data[name] if s['profile']==profile)
                    detail = report['details'][index]
                    assert detail['id']==key
                    first = detail['firstDrawMs']
                else:
                    first = data[profile]['raw'][name][index]['ms']
                track=dict(frames=frames,first=first,end=trace['stopMs'])
                if ratings:
                    text=data[profile]['raw'][name][index]['text']
                    track.update(screen=text,grade=grades[key,text] if text else 'X')
                    track['review']=ratings[key,text] if text else '未显示'
                tracks.append(track)
            clip['tracks'][profile]=tracks
        clip['audio'],clip['peaks']=clip_audio(audio_root/item['audio'],clip['stop']+150)
        clips.append(clip)
    html = (prior/'review.html').read_text()
    def section(a,b,body):
        start=html.index(a)
        return html[:start]+body+html[html.index(b,start):]
    html=section('<span>定位案例','</div>','<span>首屏回放　·　两侧分别在各自首显后停止记录</span>')
    html=section('  const notes={',"  $('note').hidden", '  const notes={}\n')
    html=section('<footer>','语料来自', '''<footer>点击首显时间跳到对应画面。竖线表示估计的开口时间，初始位置提前 0.4 秒。两侧回放各自记录到的浮窗文字，可能含日语原文和错误首稿。空白表示当时没有字幕，灰字表示该侧采集已结束。只截取首显附近的音频，无法判断后续纠错或整句质量。下方参考为整句原文和译文。<br>''')
    html=html.replace('第八轮','第九轮').replace('16 段原声回放',str(len(clips))+' 段首屏回放')
    html=html.replace('<button>主题词<b></b></button>','').replace('[track.first,track.topic]', '[track.first]')
    html=html.replace('if (caption.textContent!==', '''if(t>track[i].end){
      caption.style.color='#948f89'
      caption.textContent='记录结束'
      return
    }
    caption.style.removeProperty('color')
    if (caption.textContent!==''')
    html=html.replace("$('examples').hidden=!$('examples').querySelector('button')","$('examples').hidden=false")
    html=html.replace('试听副本调整音量','试听副本截短并调整音量')
    if ratings:
        html=html.replace('<div id="note" hidden><span>回看提示</span><p></p></div>', '''<details id="judgment"><summary>查看两侧首屏复核意见</summary><div><span>第七版</span><p id="old"></p></div><div><span>候选版</span><p id="recent"></p></div><small>仅为模型对照原文的判断，不代表真人评分。</small></details>''')
        html=section('  const notes=',"  $('ja').textContent", "  $('judgment').open=false\n")
        html=html.replace('function stats(){', '''function stats(){
  $('old').textContent=entry.tracks[model.value][0].review
  $('recent').textContent=entry.tracks[model.value][1].review''')
        html=html.replace('</style>', '''summary{cursor:pointer;color:#135e52;font-weight:600;font-size:15px}
details{margin-bottom:12px}details[open] summary{margin-bottom:9px}
</style>''')
    if full:
        html = html.replace('第七轮','第八轮').replace('3 段首屏回放','3 段完整回放')
        html = html.replace('首屏回放　·　两侧分别在各自首显后停止记录','整段回放　·　可拖动波形观察错词出现和更正')
        html = html.replace('日语开口后，中文何时出现？','听完整句，哪些词改了？')
        html = html.replace('只截取首显附近的音频，无法判断后续纠错或整句质量。','请留意错词、改写和遗漏。').replace('试听副本截短并调整音量','试听副本调整音量')
    indexed=group=='next' and label in ('pilot10','pilot12','pilot13','pilot14')
    if indexed:
        title='首次独立测试' if label=='pilot10' else '开发复测'
        for clip in clips:clip['version']=title+' · '+label
        html=html.replace('</style>',(root/'index-panel.css').read_text()+'\n</style>')
        html=html.replace('<section class="tracks"',(root/'index-panel.html').read_text()+'<section class="tracks"')
        html=html.replace('function stats(){',(root/'index-panel.js').read_text()+'\nfunction stats(){\n  refreshIndex()')
        html=html.replace('首屏回放　·　两侧分别在各自首显后停止记录',title+'　·　两侧分别在各自首显后停止记录')
    out=root/'work'/('日语整段对照.html' if full else f'日语首显对照-{group}.html')
    if indexed and label=='pilot12':out=root/'work/日语首显对照-current.html'
    if indexed and label in ('pilot13','pilot14'):out=root/f'work/日语首显对照-{label}.html'
    payload=json.dumps(clips,ensure_ascii=False,separators=(',',':')).replace('<',r'\u003c')
    out.write_text(html.replace('/* RECORDINGS */',payload[1:-1]))
    print(out, len(clips), out.stat().st_size)

if __name__=='__main__':
    generate(*sys.argv[1:3])
