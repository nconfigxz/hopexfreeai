from pathlib import Path


def sub(path, old, new):
    p = Path(path)
    s = p.read_text(encoding='utf-8')
    assert s.count(old) == 1, (path, old)
    p.write_text(s.replace(old, new), encoding='utf-8')


T = 'app/tools.py'
sub(T, '(raw if isinstance(raw, list) else [raw])[:10]:', '(raw if isinstance(raw, list) else [raw]):')
sub(T, 'else o)[:200] for o in options if o][:8]', 'else o) for o in options if o]')
sub(T, 'str(item["question"])[:500]', 'str(item["question"])')
sub(T, '1 to 10 questions, all in one call', 'Any number of questions, all in one call')
sub('app/main.py', 'asked = (asked + card)[:10]', 'asked = asked + card')

JS = 'app/static/site.js'
card = r'''  // Answers go to the model as a hidden message; the card only shows Answered or Skipped.
  let skipCard = null;
  function questionCard(anchor, questions, item) {
    const el = (tag, props = {}, ...children) => { const n = Object.assign(document.createElement(tag), props); n.append(...children); return n; };
    const status = () => el('div', { className: 'q-card', textContent: item.askState });
    if (item.askState) { anchor.after(status()); return; }
    const group = `q${Math.random().toString(36).slice(2)}`;
    const blocks = questions.map((q, i) => {
      const picks = (q.type === 'text' ? [] : q.options).map((option) => el('label', {},
        el('input', { type: q.type === 'multi' ? 'checkbox' : 'radio', name: `${group}-${i}`, value: option }), el('span', { textContent: option })));
      const typed = el('input', { type: 'text', placeholder: q.type === 'text' ? 'Type your answer' : 'Or type your own' });
      return { q, typed, node: el('fieldset', {}, el('legend', { textContent: q.question }), ...picks, typed) };
    });
    const answerButton = el('button', { type: 'submit', className: 'button button-solid', textContent: 'Answer' });
    const skipButton = el('button', { type: 'button', className: 'button', textContent: 'Skip' });
    const card = el('form', { className: 'q-card' }, ...blocks.map((b) => b.node), answerButton, skipButton);
    const close = (state) => {
      item.askState = state;
      skipCard = null;
      card.replaceWith(status());
      saveChat();
    };
    skipCard = () => close('Skipped');
    skipButton.addEventListener('click', () => {
      if (controller) return;
      close('Skipped');
      send('I skipped your questions. Continue with your best judgment.', [], true);
    });
    card.addEventListener('submit', (event) => {
      event.preventDefault();
      if (controller) return; // a reply is still running
      const parts = [];
      for (const { q, typed, node } of blocks) {
        const chosen = [...node.querySelectorAll('input:checked')].map((n) => n.value);
        const own = typed.value.trim();
        const answer = q.type === 'multi' ? [...chosen, ...(own ? [own] : [])].join(', ') : own || chosen[0];
        if (!answer) { typed.focus(); return; }
        parts.push(`Q: ${q.question}${q.options.length ? ` (options: ${q.options.join(' | ')})` : ''}\nA: ${answer}`);
      }
      close('Answered');
      send(parts.join('\n\n'), [], true);
    });
    anchor.after(card);
  }

'''
p = Path(JS)
s = p.read_text(encoding='utf-8')
a = s.index('  // The answer is sent as a message that repeats')
b = s.index('  function restoreChat()')
p.write_text(s[:a] + card + s[b:], encoding='utf-8')

sub(JS, "for (const [index, { role, content, steps, error, ask }] of history.entries()) {", "for (const [index, item] of history.entries()) {\n      const { role, content, steps, error, ask, hidden } = item;\n      if (hidden) continue;")
sub(JS, "if (ask) questionCard(node, ask, index < history.length - 1);", "if (ask) {\n        if (index < history.length - 1) item.askState = item.askState || 'Answered';\n        questionCard(node, ask, item);\n      }")
sub(JS, "async function send(message, sending) {", "async function send(message, sending, hidden = false) {\n    skipCard?.();")
sub(JS, "if (message) addNode('chat-user', message);", "if (message && !hidden) addNode('chat-user', message);")
sub(JS, "const messages = [...history, { role: 'user', content }];", "const messages = [...history, { role: 'user', content, ...(hidden && { hidden }) }];")
sub(JS, "if (ask) questionCard(replyNode, ask, false);", "if (ask) questionCard(replyNode, ask, history[history.length - 1]);")
