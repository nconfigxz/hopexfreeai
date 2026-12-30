def sub(f,a,b):
    s=open(f).read(); assert s.count(a)==1,(f,a); open(f,'w').write(s.replace(a,b))
m='app/main.py'
sub(m,'"Keep replies short and simple. Never use em dashes. "','''"You are Hope. Be clear, accurate and as brief as the question allows. Never use em dashes. "
            "Format replies in Markdown when it helps: ## headings for long answers, **bold** key points, *italic* for nuance, "
            "`inline code`, fenced ``` blocks with a language for code, bullet lists for sets, numbered lists for steps and rankings "
            "(best first), and tables for side-by-side comparisons. Short chat replies stay plain. "
            "After searching, open the best result with web_fetch when snippets are not enough. "''')
sub(m,'''                    text, calls = "", {}
''','''                    text, calls = "", {}
                    # Show a step at once so a slow model never looks frozen.
                    phase = {"id": f"thinking_{thinking_count}", "name": "thinking" if turn == 0 else "reading"}
                    thinking_count += 1
                    thinking_id = phase["id"]
                    writing = None
                    yield event({"step": {**phase, "status": "running"}})
''')
s=open(m).read()
a=s.index('                        if effort != "off" and (delta.reasoning_content')
b=s.index('                        if delta.content:\n                            text +=',a)
s=s[:a]+'''                        if (delta.content or delta.tool_calls) and thinking_id is not None:
                            yield event({"step": {**phase, "status": "done"}})
                            thinking_id = None
                        if delta.content and writing is None:
                            writing = {"id": f"writing_{turn}", "name": "writing"}
                            yield event({"step": {**writing, "status": "running"}})
'''+s[b:]
open(m,'w').write(s)
sub(m,'''                        yield event({"step": {"id": thinking_id, "name": "thinking", "status": "done"}})
                        thinking_id = None
                    calls = [''','''                        yield event({"step": {**phase, "status": "done"}})
                        thinking_id = None
                    if writing is not None:
                        yield event({"step": {**writing, "status": "done"}})
                    calls = [''')

# non-streaming: one reasoning field, same as streaming
sub('app/presentation.py','''def chat_completion_body(response: CanonicalResponse, request_id: str) -> dict[str, Any]:
    message: dict[str, Any] = {"role": "assistant", "content": response.content}
    if response.tool_calls:
        message["tool_calls"] = response.tool_calls
    if response.reasoning_summary:
        message["reasoning_summary"] = response.reasoning_summary
    if response.reasoning_content:
        message["reasoning_content"] = response.reasoning_content
''','''def chat_completion_body(response: CanonicalResponse, request_id: str) -> dict[str, Any]:
    message: dict[str, Any] = {"role": "assistant", "content": response.content}
    if response.tool_calls:
        message["tool_calls"] = response.tool_calls
    # One field only: clients that read both show the thinking twice.
    if response.reasoning_content:
        message["reasoning_content"] = response.reasoning_content
    elif response.reasoning_summary:
        message["reasoning_summary"] = response.reasoning_summary
''')
t='tests/test_gateway.py'
s=open(t).read()
i=s.index('def test_reasoning_summary_and_content_are_exposed'); k=s.index('assert upstream_body["include_reasoning"]',i)
seg=s[i:k].replace('        assert message["reasoning_summary"] == "I compared the relevant quantities."\n','        assert "reasoning_summary" not in message\n')
open(t,'w').write(s[:i]+seg+s[k:])

j='app/static/site.js'
sub(j,'''  const toolTitles = {
''','''  // Small Markdown renderer. All text is escaped before any tag is added.
  const escapeHtml = (text) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function inline(text) {
    return text.split(/(``[^\\n]+?``|`[^`\\n]+`)/).map((part, i) => {
      if (i % 2) {
        const ticks = part.startsWith('``') ? 2 : 1;
        return `<code>${escapeHtml(part.slice(ticks, -ticks).trim())}</code>`;
      }
      return escapeHtml(part)
        .replace(/\\[([^\\]]+)\\]\\((https?:\\/\\/[^\\s)]+)\\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
        .replace(/\\*\\*\\*(\\S(?:.*?\\S)?)\\*\\*\\*/g, '<strong><em>$1</em></strong>')
        .replace(/\\*\\*(\\S(?:.*?\\S)?)\\*\\*|__(\\S(?:.*?\\S)?)__/g, (_, a, b) => `<strong>${a || b}</strong>`)
        .replace(/(^|[^\\w*])\\*([^\\s*](?:[^*]*[^\\s*])?)\\*(?![\\w*])/g, '$1<em>$2</em>')
        .replace(/(^|[^\\w])_([^\\s_](?:[^_]*[^\\s_])?)_(?!\\w)/g, '$1<em>$2</em>')
        .replace(/~~(.+?)~~/g, '<del>$1</del>');
    }).join('');
  }

  const listItem = /^(\\s*)([-*+]|\\d+[.)])\\s+(.*)$/;
  const tableRule = /^\\s*\\|?\\s*:?-+:?\\s*(\\|\\s*:?-+:?\\s*)*\\|?\\s*$/;
  const cells = (line) => line.trim().replace(/^\\||\\|$/g, '').split(/(?<!\\\\)\\|/).map((c) => c.trim().replace(/\\\\\\|/g, '|'));

  function markdown(source) {
    const lines = source.replace(/\\r/g, '').split('\\n');
    let html = '';
    let i = 0;
    const startsBlock = (n) => /^\\s*(```|#{1,6}\\s|>)/.test(lines[n]) || listItem.test(lines[n])
      || (lines[n].includes('|') && lines[n + 1]?.includes('|') && tableRule.test(lines[n + 1]));
    function list() {
      const [, indent, marker] = lines[i].match(listItem);
      const tag = /\\d/.test(marker) ? 'ol' : 'ul';
      let out = tag === 'ol' ? `<ol start="${parseInt(marker, 10)}">` : '<ul>';
      let open = false;
      while (i < lines.length) {
        const match = lines[i].match(listItem);
        if (!match) {
          if (open && /^\\s+\\S/.test(lines[i]) && !/^\\s*```/.test(lines[i])) { out += `<br>${inline(lines[i++].trim())}`; continue; }
          if (!lines[i].trim() && listItem.test(lines[i + 1] || '')) { i += 1; continue; }
          break;
        }
        if (match[1].length > indent.length) { out += list(); continue; }
        if (match[1].length < indent.length || /\\d/.test(match[2]) !== (tag === 'ol')) break;
        out += `${open ? '</li>' : ''}<li>${inline(match[3])}`;
        open = true;
        i += 1;
      }
      return `${out}</li></${tag}>`;
    }
    while (i < lines.length) {
      const line = lines[i];
      let match;
      if (!line.trim()) { i += 1; continue; }
      if ((match = line.match(/^\\s*```\\s*([\\w+#.-]*)/))) {
        const code = [];
        for (i += 1; i < lines.length && !/^\\s*```\\s*$/.test(lines[i]); i += 1) code.push(lines[i]);
        i += 1;
        html += `<div class="code"><div class="code-bar"><span>${escapeHtml(match[1] || 'code')}</span><button type="button" class="code-copy">Copy</button></div><pre><code>${escapeHtml(code.join('\\n'))}</code></pre></div>`;
      } else if ((match = line.match(/^\\s*(#{1,6})\\s+(.*)$/))) {
        const level = Math.min(match[1].length + 1, 5);
        html += `<h${level}>${inline(match[2])}</h${level}>`;
        i += 1;
      } else if (/^\\s*([-*_])(\\s*\\1){2,}\\s*$/.test(line)) {
        html += '<hr>';
        i += 1;
      } else if (/^\\s*>/.test(line)) {
        const quote = [];
        while (i < lines.length && /^\\s*>/.test(lines[i])) quote.push(lines[i++].replace(/^\\s*>\\s?/, ''));
        html += `<blockquote>${markdown(quote.join('\\n'))}</blockquote>`;
      } else if (listItem.test(line)) {
        html += list();
      } else if (line.includes('|') && lines[i + 1]?.includes('|') && tableRule.test(lines[i + 1])) {
        const row = (values, tag) => `<tr>${values.map((v) => `<${tag}>${inline(v)}</${tag}>`).join('')}</tr>`;
        let body = '';
        const head = row(cells(line), 'th');
        for (i += 2; i < lines.length && lines[i].includes('|'); i += 1) body += row(cells(lines[i]), 'td');
        html += `<div class="table"><table><thead>${head}</thead><tbody>${body}</tbody></table></div>`;
      } else {
        const text = [inline(lines[i++])];
        while (i < lines.length && lines[i].trim() && !startsBlock(i)) text.push(inline(lines[i++]));
        html += `<p>${text.join('<br>')}</p>`;
      }
    }
    return html;
  }

  function render(node, text) {
    node.classList.add('md');
    node.innerHTML = markdown(text);
  }

  chat.addEventListener('click', (event) => {
    const button = event.target.closest('.code-copy');
    if (button) copyText(button.closest('.code').querySelector('code').textContent, 'Code');
  });

  const toolTitles = {
    reading: { running: 'Reading results', done: 'Read results' },
    writing: { running: 'Writing answer', done: 'Wrote answer' },
''')
sub(j,'''    return {
      step({''','''    // Tick the running step so long waits show progress.
    const ticker = window.setInterval(() => {
      for (const entry of items.values()) {
        if (entry.item.dataset.status !== 'running') continue;
        entry.title.textContent = `${stepTitle(entry.name, 'running')} ${formatDuration(Date.now() - entry.started)}`;
      }
    }, 1000);
    return {
      step({''')
sub(j,'''        if (!root.classList.contains('is-running')) return;''','''        window.clearInterval(ticker);
        if (!root.classList.contains('is-running')) return;''')
sub(j,'''        open(false);
      },''','''        open(true);
      },''')
sub(j,'''    let typing = null;''','''    let typing = null;
    let shown = '';''')
s=open(j).read()
a=s.index("      const piece = document.createElement('span');")
b=s.index("      if (stick) scrollDown();",a)
s=s[:a]+'''      shown += queue.splice(0, Math.max(1, Math.ceil(queue.length / 30))).join('');
      render(replyNode, shown);
      updateContext([...messages, { role: 'assistant', content: shown }]);
'''+s[b:]
s=s.replace("window.setTimeout(type, 22)","window.setTimeout(type, 40)")
open(j,'w').write(s)
sub(j,"        work?.finish();\n        answer","        answer")
sub(j,"replyNode.textContent = answer; // collapse the per-step spans","render(replyNode, answer);\n      work?.finish();")
sub(j,'''        const shown = replyNode.textContent;
''','')
sub(j,'''      replyNode.textContent = error instanceof''','''      replyNode.classList.remove('md');
      replyNode.textContent = error instanceof''')
open('app/static/site.css','a').write('''
.chat-reply.md { white-space: normal; animation: none; }
.md > :first-child { margin-top: 0; }
.md > :last-child { margin-bottom: 0; }
.md p, .md ul, .md ol, .md blockquote, .md .table, .md .code { margin: 0 0 10px; }
.md h2, .md h3, .md h4, .md h5 { margin: 16px 0 8px; line-height: 1.3; }
.md h2 { font-size: 19px; }
.md h3 { font-size: 17px; }
.md h4, .md h5 { font-size: 15px; }
.md ul, .md ol { padding-left: 22px; }
.md li { margin: 3px 0; }
.md li > ul, .md li > ol { margin: 3px 0 0; }
.md blockquote { padding-left: 12px; border-left: 3px solid #ddd; color: #555; }
.md hr { border: 0; border-top: 1px solid #e8e8e8; margin: 14px 0; }
.md a { color: #111; }
.md code { padding: 1px 4px; background: #f2f2f2; border-radius: 3px; font: 13px/1.5 ui-monospace, Menlo, Consolas, monospace; }
.md .code { border: 1px solid #e8e8e8; border-radius: 4px; overflow: hidden; }
.code-bar { display: flex; justify-content: space-between; align-items: center; padding: 4px 10px; background: #f2f2f2; color: #666; font-size: 11px; }
.code-copy { border: 0; background: none; color: #111; font-size: 11px; cursor: pointer; padding: 4px; }
.md pre { margin: 0; padding: 10px; overflow-x: auto; white-space: pre; }
.md pre code { padding: 0; background: none; overflow-wrap: normal; }
.md .table { overflow-x: auto; }
.md table { border-collapse: collapse; min-width: 100%; font-size: 13px; }
.md th, .md td { padding: 6px 10px; border: 1px solid #e8e8e8; text-align: left; vertical-align: top; overflow-wrap: normal; min-width: 90px; }
.md th { background: #f2f2f2; }
''')
