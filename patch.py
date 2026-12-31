import re
def sub(f,a,b):
    s=open(f,encoding='utf-8').read(); assert s.count(a)==1,(f,a); open(f,'w',encoding='utf-8').write(s.replace(a,b))
h='app/static/index.html'
s=open(h,encoding='utf-8').read()
s,n=re.subn(r'\n *<button type="button" value="(medium|xhigh|max)" aria-pressed="false">\w+</button>','',s); assert n==3
open(h,'w',encoding='utf-8').write(s)
sub(h,'<dt>none</dt><dd>Reasoning off</dd>','<dt>none</dt><dd>No thinking</dd>')
sub(h,'<dt>low, medium</dt>','<dt>low</dt>')
sub(h,'<dt>high, xhigh, max</dt>','<dt>high</dt>')
sub('app/main.py','["low", "medium", "high", "xhigh", "max"]','["none", "low", "high"]')
sub('tests/test_gateway.py','"owned_by": "hopexai"}','"owned_by": "hopexai", "reasoning_effort_levels": ["none", "low", "high"]}')
