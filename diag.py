import json, httpx
site = 'https://hopexfreeai.vercel.app'
answer, err = '', None
with httpx.stream('POST', site + '/api/test', headers={'Origin': site}, json={'messages': [{'role': 'user', 'content': 'Open https://example.com in the browser, take a screenshot and describe it.'}], 'effort': 'off'}, timeout=200) as r:
    for line in r.iter_lines():
        if line.startswith('data: {'):
            d = json.loads(line[6:])
            err = d.get('error', err)
            if 'choices' in d: answer += d['choices'][0]['delta'].get('content') or ''
print('error', err)
print('answer', answer[:200])
