"""Use the exact frozen v9 probe, changing only corpus location and the sampling metadata."""
from pathlib import Path
import json,hashlib
from unheard import selection,root

def generated():
    raw=(root/'unheard.json').read_bytes()
    assert hashlib.sha256(raw).hexdigest()=='922d226461494eb1caeb74c32cd4c66354d0aa16d1c8e2e6776cde7d2ddbc5f5'
    assert selection()==json.loads(raw)
    for script in ['trial','onset']:
        text=(root/f'{script}.cjs').read_text()
        assert text.count('../16-japanese/work/corpus')==1
        text=text.replace('../16-japanese/work/corpus','work/unheard')
        if script=='onset':
            text=text[:text.index('const refs =')] + text[text.index('const configs ='):]
            text=text[:text.index('const ids =')] + 'for (const row of rows) {\n' + text[text.index('  const wav ='):]
            text=text.replace("row.id !== refs[index].id || pcm.length / 16 !== refs[index].durationMs","pcm.length / 16 !== row.durationMs")
            text=text.replace('rms: refs[index].onsetMs, ','')
        yield root/f'new-{script}.cjs',text
if __name__=='__main__':
    for filename,text in generated():
        if filename.exists():assert filename.read_text()==text
        else:filename.write_text(text)
