"""Scan fixed TVBox snapshots without executing plugins or publishing sources."""
import json, pathlib, sys, urllib.request, urllib.parse, hashlib, re
from authorized_pipeline import normalize, parse_feed, NoRedirect

def scan(directory=None):
    config=json.load(open('scripts/tvbox_repos.json'))
    known={normalize(x['api'],'cms') for x in json.load(open('sources.json'))['sites']}
    for path in ['candidates.json','nurture.json']:
        known.update(normalize(x['api'],'cms') for x in json.load(open(path))['cms'])
    out,stats={},[]
    for i,feed in enumerate(config['fixed_repos']+[None]):
        src=feed['url'] if feed else 'seeds'
        stat={'source':src,'accepted':0,'excluded':0}
        stats.append(stat)
        try:
            if feed:
                if directory:
                    raw=(pathlib.Path(directory)/('feed'+str(i))).read_bytes()
                else:
                    if not src.startswith('https://raw.githubusercontent.com/'):
                        raise ValueError()
                    with urllib.request.build_opener(NoRedirect).open(src,timeout=12) as f:
                        raw=f.read(2000001)
                if len(raw)>2000000: raise ValueError()
                stat['sha256']=hashlib.sha256(raw).hexdigest()
                rows=[x for _,x in parse_feed(raw.decode('utf-8-sig'),'tvbox')]
            else:
                rows=config['seed_candidates']
        except (ValueError,OSError,AttributeError,TypeError) as e:
            stat['error']=type(e).__name__
            continue
        for x in rows:
            try:
                api=normalize(x['api'],'cms')
                host=urllib.parse.urlsplit(api).hostname
                if not re.fullmatch(r'(?:[a-z0-9-]+\.)+[a-z]{2,}',host) or any(host==d or host.endswith('.'+d) for d in config['blacklist_domains']):
                    raise ValueError()
            except (ValueError,TypeError):
                stat['excluded']+=1
                continue
            stat['accepted']+=1
            out.setdefault(api,set()).add(i)
    return {'feeds':stats,'unique':len(out),'known':len(known & out.keys()),
            'review_only':[{'api':u,'feed_indices':sorted(out[u])} for u in sorted(out.keys()-known)]}

if __name__=='__main__':
    print(json.dumps(scan(*sys.argv[1:]),indent=2))
