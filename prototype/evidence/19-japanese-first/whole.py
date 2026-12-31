from measure import root,results,profiles
from score import metrics
import json,sys

def evaluate(label):
    keys=json.loads((root/'topics.json').read_text())
    if keys not in metrics.groups:
        assert not keys.keys() & metrics.anchors.keys()
        metrics.groups.append(keys)
        metrics.anchors.update(keys)
        metrics.onsets.update({r['id']:r for r in json.loads((results/'test-onset.json').read_text())})
    stats=metrics.measure([results/f'whole-{label}-{p}.jsonl' for p in profiles])
    assert [r['profile'] for r in stats]==profiles and all(s['checks']==9 for s in stats)
    return stats

if __name__=='__main__':
    for name in sys.argv[1:]:
        output=evaluate(name)
        (results/f'whole-{name}.json').write_text(json.dumps(output,ensure_ascii=False,indent=2)+'\n')
        for row in output:
            print(name,row['profile'],row['firstVADms'],row['topicHits'],row['firstTopicMs'],row['erasedPer100'],row['shortPct'])
