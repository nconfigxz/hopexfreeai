import time, httpx, yaml
from app.tools import TOOLS

cfg = yaml.safe_load(open('config/hopexai.config.yaml'))
key = cfg['providers'][0]['base_urls'][0]['api_keys'][0]

def run(name, url, headers, body):
    print('=====', name, flush=True)
    start, out = time.time(), ''
    try:
        with httpx.stream('POST', url, headers=headers, json=body, timeout=90) as r:
            print('status', r.status_code)
            for line in r.iter_lines():
                if line and not line.startswith(':'):
                    out += line[:300] + '\n'
                if len(out) > 1200 or time.time() - start > 90:
                    break
    except Exception as e:
        print('exception', type(e).__name__, e)
    print(out)
    print('seconds', round(time.time() - start, 1), flush=True)

site = 'https://hopexfreeai.vercel.app'
run('live web chat', site + '/api/test', {'Origin': site}, {'messages': [{'role': 'user', 'content': 'hi'}], 'effort': 'off'})
base = {'model': 'void-v1-flash', 'stream': True, 'messages': [{'role': 'system', 'content': 'You are Hope. Be brief.'}, {'role': 'user', 'content': 'hi'}], 'reasoning_effort': 'none'}
auth = {'Authorization': 'Bearer ' + key}
upstream = 'https://0vai.vercel.app/v1/chat/completions'
for name, extra in [
    ('tools + 131072 (what web chat sends)', {'max_tokens': 131072, 'tools': TOOLS, 'tool_choice': 'auto'}),
    ('tools + 16384', {'max_tokens': 16384, 'tools': TOOLS, 'tool_choice': 'auto'}),
    ('no tools + 131072', {'max_tokens': 131072}),
    ('no tools + 16384', {'max_tokens': 16384}),
]:
    run(name, upstream, auth, {**base, **extra})
