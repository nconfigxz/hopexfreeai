import base64, io, httpx, yaml
from PIL import Image, ImageDraw

cfg = yaml.safe_load(open('config/hopexai.config.yaml'))
auth = {'Authorization': 'Bearer ' + cfg['providers'][0]['base_urls'][0]['api_keys'][0]}

def img(fmt, size):
    im = Image.new('RGB', size, 'white')
    ImageDraw.Draw(im).text((40, 40), 'Example Domain', fill='black')
    b = io.BytesIO(); im.save(b, fmt)
    return f'data:image/{fmt.lower()};base64,' + base64.b64encode(b.getvalue()).decode()

def run(name, messages):
    try:
        r = httpx.post('https://0vai.vercel.app/api/v1/chat/completions', headers=auth, timeout=60,
                       json={'messages': messages, 'max_tokens': 300, 'reasoning_effort': 'none'})
        print(name, '->', r.status_code, r.text[:400], flush=True)
    except Exception as e:
        print(name, '-> exception', type(e).__name__, e)

sys = {'role': 'system', 'content': 'You are Hope.'}
def user(url):
    return {'role': 'user', 'content': [{'type': 'text', 'text': 'Describe this.'}, {'type': 'image_url', 'image_url': {'url': url}}]}
call = {'role': 'assistant', 'content': None, 'tool_calls': [{'id': 'c1', 'type': 'function', 'function': {'name': 'browser_screenshot', 'arguments': '{}'}}]}
tool = {'role': 'tool', 'tool_call_id': 'c1', 'content': 'Screenshot taken.'}
ask = {'role': 'user', 'content': 'Take a screenshot.'}
for fmt in ('PNG', 'JPEG'):
    for size in ((64, 64), (512, 512), (1280, 720)):
        run(f'image only {fmt} {size}', [sys, user(img(fmt, size))])
run('tool history without image', [sys, ask, call, tool])
run('tool history then image', [sys, ask, call, tool, user(img('JPEG', (1280, 720)))])
