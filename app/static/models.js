// Custom model panel: provider wheel, keys kept in this browser, model list, reasoning and context.
(() => {
  const byId = (id) => document.getElementById(id);
  const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };
  const P = [
    ['nvidia', 'NVIDIA NIM', 'https://integrate.api.nvidia.com/v1'], ['openrouter', 'OpenRouter', 'https://openrouter.ai/api/v1'],
    ['claude', 'Claude', 'https://api.anthropic.com/v1'], ['openai', 'OpenAI', 'https://api.openai.com/v1'],
    ['tokenharbor', 'TokenHarbor', 'https://tokenharbor.ai/v1'], ['deepseek', 'DeepSeek', 'https://api.deepseek.com/v1'],
    ['google', 'Google', 'https://generativelanguage.googleapis.com/v1beta'], ['groq', 'Groq', 'https://api.groq.com/openai/v1'],
    ['mistral', 'Mistral', 'https://api.mistral.ai/v1'], ['xai', 'xAI', 'https://api.x.ai/v1'], ['custom', 'Custom', ''],
  ];
  const STORE = 'hope-models';
  let data = { saved: {}, active: null };
  try { data = { ...data, ...JSON.parse(localStorage.getItem(STORE)) }; } catch { /* storage blocked */ }
  const keep = () => { try { localStorage.setItem(STORE, JSON.stringify(data)); } catch { /* storage blocked */ } };
  const logo = (id) => el('img', { src: `/static/logos/${id}.png`, alt: '' });

  const wheel = el('div', { className: 'cm-wheel' });
  const title = el('b', { className: 'cm-name' });
  const url = el('input', { type: 'url', autocomplete: 'off', spellcheck: false, placeholder: 'https://your-server/v1' });
  const key = el('input', { type: 'password', autocomplete: 'off', placeholder: 'API key' });
  const save = el('button', { type: 'submit', className: 'button button-solid', textContent: 'Save' });
  const note = el('small', { className: 'cm-note' });
  const list = el('div', { className: 'cm-models' });
  const forget = el('button', { type: 'button', className: 'cm-forget', textContent: 'Remove this provider', hidden: true });
  const skeleton = () => el('div', { className: 'cm-skeleton' }, ...Array.from({ length: 7 }, () => el('i')));
  const side = el('div');
  const form = el('form', {}, el('label', { textContent: 'Base URL' }), url, el('label', { textContent: 'API key' }), key, save);
  const panel = el('dialog', { className: 'cm-panel' }, wheel, title,
    el('div', { className: 'cm-cols' }, el('div', { className: 'cm-left' }, form, note, list, forget),
      el('aside', {}, el('span', { textContent: 'Saved' }), side)));
  document.body.append(panel);

  const keyBox = (id) => {
    key.value = '';
    key.placeholder = data.saved[id]?.key ? 'API key saved. Type and save to change it.' : 'API key';
  };
  let current = -1;
  const show = (index) => {
    if (index === current) return;
    current = index;
    const [id, name, base] = P[index];
    title.textContent = name;
    url.value = data.saved[id]?.url || base;
    // A saved key is never shown again; leaving the box empty keeps it.
    keyBox(id);
    note.textContent = '';
    list.replaceChildren();
    if (data.saved[id]) draw(id);
    saved();
  };
  const center = () => {
    const middle = wheel.getBoundingClientRect().left + wheel.clientWidth / 2;
    const gaps = [...wheel.children].map((b) => { const r = b.getBoundingClientRect(); return Math.abs(r.left + r.width / 2 - middle); });
    const best = gaps.indexOf(Math.min(...gaps));
    [...wheel.children].forEach((b, i) => { b.className = i === best ? 'on' : Math.abs(i - best) === 1 ? 'near' : ''; });
    title.textContent = P[best][1];
    clearTimeout(settle);
    if (current < 0) show(best); else settle = setTimeout(() => show(best), 140);
  };
  let settle = 0;
  const go = (index, smooth = true) => wheel.children[index].scrollIntoView({ behavior: smooth ? 'smooth' : 'instant', inline: 'center', block: 'nearest' });
  P.forEach(([id, name], i) => {
    const button = el('button', { type: 'button', onclick: () => go(i) }, logo(id));
    button.setAttribute('aria-label', name);
    wheel.append(button);
  });
  let frame = 0;
  wheel.addEventListener('scroll', () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(center); });

  const shut = () => {
    panel.classList.add('is-closing');
    window.setTimeout(() => { panel.classList.remove('is-closing'); panel.close(); }, 200);
  };
  panel.addEventListener('cancel', (e) => { e.preventDefault(); shut(); });
  panel.addEventListener('click', (e) => { if (e.target === panel && e.clientY < panel.getBoundingClientRect().top) shut(); });

  // Reasoning menu and context bar follow the chosen model.
  const menu = byId('effort-panel');
  const effortSelect = byId('effort');
  const effortLabel = byId('effort-label');
  const builtIn = menu.innerHTML;
  const EFFORT_STORE = 'hope-effort';
  let efforts = {};
  try { efforts = JSON.parse(localStorage.getItem(EFFORT_STORE)) || {}; } catch { /* storage blocked */ }
  const keepEfforts = () => { try { localStorage.setItem(EFFORT_STORE, JSON.stringify(efforts)); } catch { /* storage blocked */ } };
  const effortKey = (active = data.active) => active ? `${active.provider}:${active.model}` : 'hope';
  const LABELS = { default: 'Default', off: 'Off', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'xHigh', max: 'Max' };
  const pickEffort = (value) => {
    effortSelect.value = value;
    effortLabel.textContent = `Reasoning: ${LABELS[value] || value}`;
    menu.querySelectorAll('button').forEach((option) => option.setAttribute('aria-pressed', String(option.value === value)));
  };
  function apply(changed, preset) {
    const active = data.active;
    window.hopeContext?.(active ? active.context || 128000 : 0);
    if (!changed) return;
    let levels;
    if (!active) {
      menu.innerHTML = builtIn;
      levels = [...menu.querySelectorAll('button')].map((option) => option.value);
    } else {
      const template = document.createElement('div');
      template.innerHTML = builtIn;
      const sample = template.querySelector('button');
      levels = ['off', 'default', ...(active.levels || [])].filter((value, index, all) => value && all.indexOf(value) === index);
      menu.replaceChildren(...levels.map((value) => {
        const option = sample.cloneNode(true);
        option.value = value;
        option.textContent = LABELS[value] || value;
        option.setAttribute('aria-pressed', String(value === 'off'));
        return option;
      }));
      const select = byId('effort');
      if (select.options) for (const value of levels) if (![...select.options].some((o) => o.value === value)) select.add(new Option(LABELS[value], value));
    }
    const key = effortKey(active);
    let value = preset !== undefined ? preset : efforts[key];
    if (!levels.includes(value)) value = levels.includes('default') ? 'default' : levels[0];
    if (levels.includes(value)) pickEffort(value);
    if (preset !== undefined) { efforts[key] = value; keepEfforts(); }
  }
  const rememberEffort = () => {
    const value = effortSelect.value;
    const levels = [...menu.querySelectorAll('button')].map((option) => option.value);
    if (!levels.includes(value)) return;
    efforts[effortKey()] = value;
    keepEfforts();
  };
  menu.addEventListener('click', rememberEffort);
  menu.addEventListener('input', (event) => { if (event.target?.matches?.('input[type="range"]')) rememberEffort(); });

  const choose = (id, model) => {
    data.active = model ? { provider: id, model: model.id, name: nameOf(model), context: model.context, levels: model.levels, reasoning: !!model.reasoning } : null;
    keep(); apply(true, 'default'); saved();
    for (const row of list.querySelectorAll('[data-model]')) row.classList.toggle('on', row.dataset.model === (model ? model.id : ''));
  };
  const WORDS = { gpt: 'GPT', glm: 'GLM', ai: 'AI', vl: 'VL', it: 'IT', deepseek: 'DeepSeek', openai: 'OpenAI', minimax: 'MiniMax' };
  // Used when neither the provider nor the catalog gives a name: claude-opus-4.8 -> Claude Opus 4.8
  const pretty = (modelId) => modelId.split('/').pop().split(/[-_:]+/)
    .map((w) => WORDS[w.toLowerCase()] || w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  const nameOf = (m) => m.name || pretty(m.id);

  function draw(id) {
    const models = data.saved[id]?.models || [];
    const search = el('input', { type: 'search', placeholder: `Search ${models.length} models` });
    const rows = el('div');
    const fill = () => {
      rows.replaceChildren(...[{ id: 'Hope (default)', hope: true }, ...models.filter((m) => `${m.id} ${nameOf(m)}`.toLowerCase().includes(search.value.toLowerCase()))]
        .slice(0, 200).map((m, i) => {
          const on = m.hope ? !data.active : data.active?.provider === id && data.active.model === m.id;
          const size = m.hope ? '' : !m.context ? '?' : m.context >= 1e6 ? `${+(m.context / 1e6).toFixed(1)}M` : `${Math.round(m.context / 1000)}K`;
          const row = el('button', { type: 'button', className: on ? 'on' : '', onclick: () => choose(id, m.hope ? null : m) },
            el('span', { textContent: m.hope ? m.id : nameOf(m), title: m.hope ? m.id : `${nameOf(m)} (${m.id})` }), el('small', { textContent: size }));
          row.dataset.model = m.hope ? '' : m.id;
          row.style.animationDelay = `${Math.min(i, 10) * 30}ms`;
          return row;
        }));
    };
    // Rows animate in once; filtering while typing should not blink.
    search.oninput = () => { rows.className = 'still'; fill(); };
    list.replaceChildren(search, rows);
    fill();
  }
  function saved() {
    forget.hidden = !data.saved[P[current]?.[0]];
    const cards = P.filter(([id]) => data.saved[id]).map(([id, name]) => {
      let card = [...side.children].find((c) => c.dataset.id === id);
      if (!card) {
        card = el('button', { type: 'button' }, logo(id), el('b', { textContent: name }));
        card.dataset.id = id;
        card.setAttribute('aria-label', `Saved ${name}`);
        card.onclick = () => go(P.findIndex((p) => p[0] === id));
      }
      card.className = [P[current]?.[0] === id && 'on', data.active?.provider === id && 'used'].filter(Boolean).join(' ');
      return card;
    });
    if (cards.length !== side.children.length || cards.some((c, i) => side.children[i] !== c)) side.replaceChildren(...cards);
  }
  forget.addEventListener('click', () => {
    const [id] = P[current];
    delete data.saved[id];
    if (data.active?.provider === id) { data.active = null; apply(true); }
    keep(); saved();
    list.replaceChildren();
    url.value = P[current][2];
    keyBox(id);
    note.textContent = '';
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const [id] = P[current];
    const old = data.saved[id];
    const entry = { url: url.value.trim(), key: key.value.trim() || old?.key };
    if (!entry.url || !entry.key) { note.textContent = 'Enter the base URL and API key.'; return; }
    // Nothing changed and the models are already here: no need to fetch again.
    if (old?.models?.length && old.url === entry.url && old.key === entry.key) { keyBox(id); note.textContent = ''; draw(id); return; }
    save.disabled = true;
    note.textContent = '';
    list.replaceChildren(skeleton());
    try {
      const response = await fetch('/api/providers/models', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: id, base_url: entry.url, api_key: entry.key }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error?.message || `Failed (HTTP ${response.status}).`);
      data.saved[id] = { ...entry, models: body.models };
    } catch (error) {
      // Keep the setup and let the person type a model name.
      data.saved[id] = { ...entry, models: data.saved[id]?.models || [] };
      note.textContent = `${error.message} You can type a model name below.`;
    } finally {
      save.disabled = false;
    }
    keep(); saved();
    if (P[current][0] !== id) return;
    keyBox(id);
    draw(id);
    if (!data.saved[id].models.length) {
      const manual = el('input', { placeholder: 'Model name, then press Enter' });
      manual.onkeydown = (e) => { if (e.key === 'Enter' && manual.value.trim()) choose(id, { id: manual.value.trim() }); };
      list.prepend(manual);
    }
  });

  byId('cm-open').addEventListener('click', () => {
    panel.showModal();
    saved();
    const index = Math.max(0, P.findIndex((p) => p[0] === data.active?.provider));
    current = -1;
    go(index, false);
    center();
  });
  window.hopeModel = {
    custom() {
      const a = data.active;
      const s = a && data.saved[a.provider];
      return s ? { provider: a.provider, base_url: s.url, api_key: s.key, model: a.model, reasoning: a.reasoning } : null;
    },
    info() {
      const a = data.active;
      if (!a) return { custom: false, provider: 'hopexai', provider_name: 'HopeXAI', model: 'hopexai', name: 'Hope (default)', context_window: 1048576 };
      return {
        custom: true,
        provider: a.provider,
        provider_name: P.find((p) => p[0] === a.provider)?.[1] || a.provider,
        model: a.model,
        name: a.name || pretty(a.model),
        context_window: a.context || 128000,
      };
    },
  };
  window.setTimeout(() => { apply(true); }, 0);
})();
