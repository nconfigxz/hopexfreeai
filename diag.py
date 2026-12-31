import time, json, httpx
site = 'https://hopexfreeai.vercel.app'
def run(name, text, effort):
    print('=====', name, flush=True)
    start, steps, answer, err = time.time(), [], '', None
    try:
        with httpx.stream('POST', site + '/api/test', headers={'Origin': site}, json={'messages': [{'role': 'user', 'content': text}], 'effort': effort}, timeout=200) as r:
            print('status', r.status_code)
            if r.status_code != 200:
                print(r.read()[:500])
            for line in r.iter_lines():
                if not line.startswith('data: {'):
                    continue
                d = json.loads(line[6:])
                if 'error' in d: err = d['error']
                if 'step' in d and d['step']['status'] != 'running': steps.append(d['step'].get('name', '') + ':' + d['step']['status'])
                if 'resume' in d: steps.append('resume')
                if 'choices' in d: answer += d['choices'][0]['delta'].get('content') or ''
                if time.time() - start > 200: break
    except Exception as e:
        print('exception', type(e).__name__, e)
    print('steps', steps)
    print('error', err)
    print('answer', answer[:200].replace('\n', ' '))
    print('seconds', round(time.time() - start, 1), flush=True)
run('low', 'What is 17 * 23?', 'low')
run('high', 'What is 17 * 23?', 'high')
run('search', 'Search the web: what is the newest Python release?', 'off')
run('browser', 'Open https://example.com in the browser, take a screenshot and describe it.', 'off')
run('long', 'Write a detailed 1500 word essay about the history of computing.', 'high')
