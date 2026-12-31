"""Split before looking at any transcript, voice-onset estimate or model output."""
import json
import hashlib
from pathlib import Path
root = Path(__file__).resolve().parent
def select():
    rows = [json.loads(s)['id'] for s in (root.parent/'16-japanese/results/references.jsonl').read_text().splitlines()]
    known = {1894}
    for name in ('16-japanese','17-japanese-speed','18-japanese-latency'):
        for p in (root.parent/name/'results').glob('*-*.jsonl'):
            for line in p.read_text().splitlines():
                r = json.loads(line)
                if 'events' in r: known.add(r['id'])
    def key(i):
        return hashlib.sha256(('livesub-ja-first-v9:'+str(i)).encode()).hexdigest()
    pool = sorted(set(rows) - known, key=key)
    assert len(rows)==320 and len(pool)>200
    return {'excluded':sorted(known),'test':pool[:16],'reserve':pool[16:32],
            'development':[1976,1854,1903,1877,1993,1735,1680,1705]}
if __name__=='__main__':
    print(json.dumps(select(), indent=2))
