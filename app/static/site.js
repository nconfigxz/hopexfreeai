(() => {
  const baseUrl = `${window.location.origin}/v1`;
  const baseNode = document.getElementById('base-url');
  const feedback = document.getElementById('feedback');
  const announcement = document.getElementById('announcement');
  const generateButton = document.getElementById('generate-key');
  const result = document.getElementById('key-result');
  const keyNode = document.getElementById('api-key');
  const keyNote = result.querySelector('.key-note');
  const copyBaseButton = document.getElementById('copy-base');
  const copyKeyButton = document.getElementById('copy-key');
  const copyModelButton = document.getElementById('copy-model');
  const modelNode = document.getElementById('model-id');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  const keyAnnouncement = 'API key generated. Copy it now. This key will not be shown again. Generating another key will not revoke this one.';
  const noticeVisibleMs = 6500;
  const resultMotionMs = 520;
  const noticeMotionMs = 420;
  const motionEasing = 'cubic-bezier(.2,.75,.25,1)';
  const activeMotions = new Map();
  let noticeFadeTimer;
  let announcementFrame = null;

  function finishMotionsForReducedMotion(event) {
    if (!event.matches) return;
    for (const { animation } of activeMotions.values()) {
      try {
        animation.finish();
      } catch (_) {
        // A motion that has already been canceled needs no further work.
      }
    }
  }
  if (typeof reducedMotion.addEventListener === 'function') {
    reducedMotion.addEventListener('change', finishMotionsForReducedMotion);
  } else if (typeof reducedMotion.addListener === 'function') {
    reducedMotion.addListener(finishMotionsForReducedMotion);
  }

  baseNode.textContent = baseUrl;

  const homeView = document.getElementById('home-view');
  const infoView = document.getElementById('info-view');

  const testView = document.getElementById('test-view');
  const titles = { '/info': 'HopeXAI — Model details', '/test': 'HopeXAI — Test' };

  function showView(moveFocus) {
    const path = window.location.pathname;
    homeView.hidden = path === '/info' || path === '/test';
    infoView.hidden = path !== '/info';
    testView.hidden = path !== '/test';
    document.title = titles[path] || 'HopeXAI — One API. Hope.';
    if (path === '/info') {
      infoView.scrollTop = 0;
      if (moveFocus) document.getElementById('info-title').focus({ preventScroll: true });
    }
  }
  window.addEventListener('popstate', () => showView(true));
  document.querySelectorAll('a[href="/info"], a[href="/test"], a[href="/"]').forEach((link) => {
    link.addEventListener('click', (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      window.history.pushState(null, '', link.getAttribute('href'));
      showView(true);
    });
  });
  showView(false);

  function canAnimate(element) {
    return !reducedMotion.matches && typeof element.animate === 'function';
  }

  function playMotion(element, keyframes, duration, onFinish) {
    if (!canAnimate(element)) {
      onFinish?.();
      return Promise.resolve();
    }

    let animation;
    try {
      animation = element.animate(keyframes, {
        duration,
        easing: motionEasing,
        fill: 'both',
      });
    } catch (_) {
      onFinish?.();
      return Promise.resolve();
    }
    const motion = { animation, promise: null };
    activeMotions.set(element, motion);
    motion.promise = animation.finished.then(() => {
      if (activeMotions.get(element) !== motion) return;
      activeMotions.delete(element);
      try {
        onFinish?.();
      } finally {
        animation.cancel();
      }
    }).catch(() => {
      if (activeMotions.get(element) === motion) activeMotions.delete(element);
    });
    return motion.promise;
  }

  function marginTopOf(element) {
    return Number.parseFloat(window.getComputedStyle(element).marginTop) || 0;
  }

  function expandFlowElement(element, duration, offset = 8) {
    element.hidden = false;
    if (!canAnimate(element) || window.getComputedStyle(element).display === 'none') {
      return Promise.resolve();
    }

    const height = element.getBoundingClientRect().height;
    if (height <= 0) return Promise.resolve();
    const marginTop = marginTopOf(element);
    element.style.overflow = 'hidden';

    return playMotion(element, [
      {
        height: '0px',
        marginTop: '0px',
        opacity: 0,
        transform: `translateY(${offset}px)`,
      },
      {
        height: `${height}px`,
        marginTop: `${marginTop}px`,
        opacity: 1,
        transform: 'translateY(0)',
      },
    ], duration, () => element.style.removeProperty('overflow'));
  }

  function collapseFlowElement(element, duration, onFinish, offset = -4) {
    if (element.hidden) return Promise.resolve();
    const style = window.getComputedStyle(element);
    const height = element.getBoundingClientRect().height;
    if (style.display === 'none' || height <= 0) {
      onFinish?.();
      return Promise.resolve();
    }
    if (!canAnimate(element)) {
      onFinish?.();
      return Promise.resolve();
    }

    const marginTop = marginTopOf(element);
    element.style.overflow = 'hidden';
    return playMotion(element, [
      {
        height: `${height}px`,
        marginTop: `${marginTop}px`,
        opacity: 1,
        transform: 'translateY(0)',
      },
      {
        height: '0px',
        marginTop: '0px',
        opacity: 0,
        transform: `translateY(${offset}px)`,
      },
    ], duration, () => {
      onFinish?.();
      element.style.removeProperty('overflow');
    });
  }

  function setFeedback(message, error = false) {
    feedback.textContent = message;
    feedback.classList.toggle('error', error);
    feedback.classList.remove('is-entering');
    if (message) {
      void feedback.offsetWidth;
      feedback.classList.add('is-entering');
    }
  }

  function announce(message) {
    if (announcementFrame !== null) window.cancelAnimationFrame(announcementFrame);
    announcement.textContent = '';
    announcementFrame = window.requestAnimationFrame(() => {
      announcement.textContent = message;
      announcementFrame = null;
    });
  }

  async function replaceKey(value) {
    if (keyNode.textContent === value) return;
    if (!canAnimate(keyNode)) {
      keyNode.textContent = value;
      return;
    }

    await playMotion(keyNode, [
      { opacity: 1, transform: 'translateY(0)' },
      { opacity: 0, transform: 'translateY(-3px)' },
    ], 140, () => {
      keyNode.textContent = value;
    });
    await playMotion(keyNode, [
      { opacity: 0, transform: 'translateY(3px)' },
      { opacity: 1, transform: 'translateY(0)' },
    ], 190);
  }

  async function showKeyNote() {
    const activeMotion = activeMotions.get(keyNote);
    if (activeMotion) await activeMotion.promise;
    if (!keyNote.hidden) return;
    await expandFlowElement(keyNote, noticeMotionMs, 5);
  }

  function scheduleNoticeFade() {
    window.clearTimeout(noticeFadeTimer);
    noticeFadeTimer = window.setTimeout(() => {
      noticeFadeTimer = null;
      const activeMotion = activeMotions.get(keyNote);
      if (activeMotion) {
        void activeMotion.promise.then(() => collapseNotice());
      } else {
        void collapseNotice();
      }
    }, noticeVisibleMs);
  }

  function collapseNotice() {
    if (keyNote.hidden) return Promise.resolve();
    return collapseFlowElement(keyNote, noticeMotionMs, () => {
      keyNote.hidden = true;
    });
  }

  async function copyText(value, label) {
    try {
      await navigator.clipboard.writeText(value);
      setFeedback(`${label} copied.`);
    } catch (_) {
      const field = document.createElement('textarea');
      field.value = value;
      field.setAttribute('readonly', '');
      field.style.position = 'fixed';
      field.style.opacity = '0';
      document.body.appendChild(field);
      field.select();
      const copied = document.execCommand('copy');
      field.remove();
      if (copied) setFeedback(`${label} copied.`);
      else setFeedback('Copy was blocked by this browser. Select and copy the value.', true);
    }
  }

  document.querySelectorAll('.button').forEach((button) => {
    const release = () => button.classList.remove('is-pressed');
    button.addEventListener('pointerdown', () => button.classList.add('is-pressed'));
    button.addEventListener('pointerup', release);
    button.addEventListener('pointercancel', release);
    button.addEventListener('pointerleave', release);
    button.addEventListener('blur', release);
    button.addEventListener('click', () => {
      button.classList.remove('is-pressed', 'is-clicked');
      void button.offsetWidth;
      button.classList.add('is-clicked');
    });
    button.addEventListener('animationend', (event) => {
      if (event.animationName === 'button-feedback') button.classList.remove('is-clicked');
    });
  });

  feedback.addEventListener('animationend', (event) => {
    if (event.animationName === 'feedback-enter') feedback.classList.remove('is-entering');
  });

  copyBaseButton.addEventListener('click', () => copyText(baseUrl, 'Base URL'));
  copyKeyButton.addEventListener('click', () => copyText(keyNode.textContent, 'API key'));
  copyModelButton.addEventListener('click', () => copyText(modelNode.textContent, 'Model ID'));

  generateButton.addEventListener('click', async () => {
    generateButton.disabled = true;
    generateButton.textContent = 'Generating…';
    setFeedback('');
    announce('Generating an API key.');
    try {
      const response = await fetch('/api/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: '{}',
        cache: 'no-store',
        credentials: 'same-origin',
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const message = typeof data?.error?.message === 'string'
          ? data.error.message
          : `Key generation failed (HTTP ${response.status}).`;
        const code = typeof data?.error?.code === 'string' ? `Code: ${data.error.code}. ` : '';
        const requestId = response.headers.get('x-request-id');
        const reference = requestId ? ` Reference: ${requestId}.` : '';
        throw new Error(`${message} ${code}${reference}`.trim());
      }
      if (typeof data.api_key !== 'string' || !data.api_key.startsWith('hx_')) {
        throw new Error('The server returned an invalid key response.');
      }

      announce(keyAnnouncement);
      if (result.hidden) {
        keyNode.textContent = data.api_key;
        await expandFlowElement(result, resultMotionMs);
      } else {
        await replaceKey(data.api_key);
        await showKeyNote();
      }
      scheduleNoticeFade();
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : 'A key could not be generated.', true);
    } finally {
      generateButton.disabled = false;
      generateButton.textContent = 'Generate API key';
    }
  });

  const byId = (id) => document.getElementById(id);
  const composer = byId('composer');
  const messageNode = byId('message');
  const sendButton = byId('send');
  const chat = byId('chat');
  const chatEmpty = byId('chat-empty');
  const imageInput = byId('image-input');
  const attachment = byId('attachment');
  const effortNode = byId('effort');
  const contextBar = byId('context-bar');
  const contextLabel = byId('context-label');
  // Base64 adds a third; the host rejects request bodies over about 4.5 MB.
  const maxVideoBytes = 3000000;
  const maxFiles = 10;
  const maxAttachedChars = 4100000; // all attachments share one request
  let contextLimit = 1048576; // estimated tokens per web chat; a custom model changes it
  const maxOutput = 131072; // model maximum output tokens per reply
  let history = []; // also kept in this browser, so a reload keeps the chat
  const CHAT_KEY = 'hope-chat';
  let files = []; // data URLs waiting to be sent
  let session = 0;
  let controller = null; // set while a reply is being generated

  const effortPanel = byId('effort-panel');
  function openPanel(open) {
    effortPanel.classList.toggle('is-open', open);
    effortNode.setAttribute('aria-expanded', String(open));
  }
  effortNode.addEventListener('click', () => openPanel(!effortPanel.classList.contains('is-open')));
  effortPanel.addEventListener('click', (event) => {
    const option = event.target.closest('button');
    if (!option) return;
    effortNode.value = option.value;
    byId('effort-label').textContent = `Reasoning: ${option.textContent}`;
    effortPanel.querySelectorAll('button').forEach((item) => item.setAttribute('aria-pressed', String(item === option)));
    openPanel(false);
  });
  document.addEventListener('click', (event) => {
    if (!event.target.closest('.effort')) openPanel(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') openPanel(false);
  });

  // Messages written while a reply is running wait here; "send now" steers the reply.
  const queueNode = byId('queue');
  let queue_ = [];
  let steering = false;
  const icons = {
    'Send now': '<path d="M12 19V5M6 11l6-6 6 6"/>',
    'Edit': '<path d="M4 20h4L19 9l-4-4L4 16v4z"/>',
    'Delete': '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>',
  };
  const hasDraft = () => Boolean(messageNode.value.trim() || files.length);
  function syncButton() {
    const stop = Boolean(controller) && !hasDraft();
    sendButton.textContent = stop ? 'Stop' : 'Send';
    sendButton.classList.toggle('is-stop', stop);
  }

  function renderQueue() {
    queueNode.hidden = !queue_.length;
    queueNode.replaceChildren(...queue_.map((entry) => {
      const row = document.createElement('div');
      row.className = 'queue-item';
      const label = document.createElement('span');
      const count = entry.files.length ? `[${entry.files.length} attached] ` : '';
      label.textContent = count + entry.message;
      row.appendChild(label);
      for (const [name, path] of Object.entries(icons)) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'icon-button';
        button.title = name;
        button.setAttribute('aria-label', name);
        button.innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
        button.addEventListener('click', () => act(name, entry));
        row.appendChild(button);
      }
      return row;
    }));
  }

  function act(name, entry) {
    queue_ = queue_.filter((item) => item !== entry);
    if (name === 'Send now') {
      queue_.unshift(entry);
      if (controller) {
        steering = true;
        controller.abort();
      } else sendNext();
    } else if (name === 'Edit') {
      // Keep any unsent draft by queueing it in turn.
      if (hasDraft()) queue_.push({ message: messageNode.value.trim(), files });
      messageNode.value = entry.message;
      setFiles(entry.files);
      messageNode.focus();
    }
    renderQueue();
    syncButton();
  }

  function sendNext() {
    const entry = queue_.shift();
    renderQueue();
    if (entry) send(entry.message, entry.files);
  }

  function setGenerating(active) {
    controller = active ? new AbortController() : null;
    syncButton();
  }
  messageNode.addEventListener('input', syncButton);

  function estimate(messages) {
    let total = 0;
    for (const { content, trace, seen } of messages) {
      for (const part of Array.isArray(content) ? content : [{ type: 'text', text: content }]) {
        total += part.type === 'text' ? Math.ceil(part.text.length / 3) : 1024;
      }
      if (Array.isArray(trace)) total += Math.ceil(JSON.stringify(trace).length / 3);
      if (typeof seen === 'string') total += Math.ceil(seen.length / 3);
    }
    return total;
  }

  // Images and video are too large for browser storage, so only their text is kept.
  // Every step, including reasoning/reading, stays saved with its trace so a reload
  // restores the same UI and the model keeps the earlier tool context. Only oversized
  // step text or, near the storage quota, older traces are trimmed as a last resort.
  function saveChat() {
    if (!history.length) return;
    const base = history.map((item) => (Array.isArray(item.content)
      ? { ...item, content: `${item.content[0].text} [earlier attachment]` } : item));
    const trimSteps = (items, limit) => items.map((item) => (Array.isArray(item.steps)
      ? { ...item, steps: item.steps.map((step) => ({
        ...step,
        ...(typeof step.thought === 'string' && step.thought.length > limit ? { thought: step.thought.slice(0, limit) } : {}),
        ...(typeof step.output === 'string' && step.output.length > limit ? { output: step.output.slice(0, limit) } : {}),
      })) } : item));
    const withoutOldTraces = (items) => items.map((item, index, list) => {
      if (!item.trace || index >= list.length - 8) return item;
      const { trace, ...rest } = item;
      return rest;
    });
    const lean = withoutOldTraces(trimSteps(base, 500));
    const attempts = [
      base,
      trimSteps(base, 8000),
      trimSteps(base, 2000),
      trimSteps(base, 500),
      lean,
      trimSteps(lean, 120),
    ];
    for (const items of attempts) {
      try { localStorage.setItem(CHAT_KEY, JSON.stringify(items)); return; } catch { /* try a smaller copy */ }
    }
  }

  // Answers go to the model as a hidden message; the card only shows Answered or Skipped.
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

  function restoreChat() {
    if (history.length) return;
    try { history = JSON.parse(localStorage.getItem(CHAT_KEY)) || []; } catch { history = []; }
    if (!history.length) return;
    for (const [index, item] of history.entries()) {
      const { role, content, steps, error, ask, hidden, previews } = item;
      if (hidden) continue;
      const node = addNode(role === 'user' ? 'chat-user' : 'chat-reply', role === 'user' ? content : '');
      if (role === 'user') continue;
      if (error) node.textContent = error;
      else render(node, content);
      if (ask) {
        if (index < history.length - 1) item.askState = item.askState || 'Answered';
        questionCard(node, ask, item);
      }
      if (steps?.length) {
        const work = createWork(node);
        steps.forEach((step) => work.step(step));
        work.finish('done');
        node.previousSibling.querySelector('.work-toggle span').textContent = 'Worked';
      }
      for (const preview of previews || []) {
        const card = window.hopePreview?.card(preview);
        if (card) node.before(card);
      }
    }
    updateContext();
  }

  function updateContext(messages = history) {
    if (messages === history) saveChat();
    const percent = Math.min(100, Math.ceil((estimate(messages) / contextLimit) * 100));
    contextBar.value = percent;
    const short = (count) => (count < 1000 ? String(count) : `${Number((count / 1000).toFixed(1))}k`);
    const limitLabel = contextLimit >= 1048576 ? `${Number((contextLimit / 1048576).toFixed(1))}M` : `${Math.floor(contextLimit / 1000)}k`;
    contextLabel.textContent = `${short(estimate(messages))} / ${limitLabel}`;
  }

  const scrollDown = () => { chat.scrollTop = chat.scrollHeight; };

  function addNode(className, text) {
    const node = document.createElement('div');
    node.className = className;
    node.textContent = text;
    chatEmpty.hidden = true;
    chat.appendChild(node);
    scrollDown();
    return node;
  }

  const isVideoUrl = (url) => url.startsWith('data:video/');
  function thumbnail(url) {
    const video = isVideoUrl(url);
    const node = document.createElement(video ? 'video' : 'img');
    node.src = url;
    if (video) {
      node.muted = false;
      node.playsInline = true;
      node.preload = 'metadata';
    } else node.alt = 'Attached image';
    return node;
  }

  function setFiles(list) {
    files = list;
    attachment.hidden = !files.length;
    syncButton();
    attachment.replaceChildren(...files.map((url, index) => {
      const item = document.createElement('div');
      item.className = 'attachment-item';
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'icon-button';
      remove.setAttribute('aria-label', 'Remove attachment');
      remove.textContent = '\u00d7';
      remove.addEventListener('click', () => setFiles(files.filter((_, i) => i !== index)));
      item.append(thumbnail(url), remove);
      return item;
    }));
  }

  const readFile = (file) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('That file could not be read.'));
    reader.readAsDataURL(file);
  });

  async function prepare(file) {
    if (file.type.startsWith('video/')) {
      if (file.size > maxVideoBytes) throw new Error('That video is too large. The limit is 3 MB.');
      return readFile(file);
    }
    if (!file.type.startsWith('image/')) throw new Error('Only images and videos can be attached.');
    const data = await readFile(file);
    return new Promise((resolve, reject) => {
      const source = new Image();
      source.onload = () => {
        // Shrink before sending to stay within request size limits.
        const scale = Math.min(1, 768 / Math.max(source.width, source.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(source.width * scale));
        canvas.height = Math.max(1, Math.round(source.height * scale));
        const context = canvas.getContext('2d');
        context.fillStyle = '#fff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(source, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.7));
      };
      source.onerror = () => reject(new Error('That image format is not supported.'));
      source.src = data;
    });
  }

  byId('attach').addEventListener('click', () => imageInput.click());
  imageInput.addEventListener('change', async () => {
    const picked = Array.from(imageInput.files);
    imageInput.value = '';
    const current = session;
    for (const file of picked) {
      try {
        const url = await prepare(file);
        if (current !== session) return;
        if (files.length >= maxFiles) throw new Error(`You can attach up to ${maxFiles} files.`);
        if (files.join('').length + url.length > maxAttachedChars) throw new Error('Those attachments are too large to send together.');
        setFiles([...files, url]);
      } catch (error) {
        addNode('chat-reply', error.message);
        if (files.length >= maxFiles) break;
      }
    }
  });

  // Small Markdown renderer. All text is escaped before any tag is added.
  const escapeHtml = (text) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function inline(text) {
    return text.split(/(``[^\n]+?``|`[^`\n]+`)/).map((part, i) => {
      if (i % 2) {
        const ticks = part.startsWith('``') ? 2 : 1;
        return `<code>${escapeHtml(part.slice(ticks, -ticks).trim())}</code>`;
      }
      return escapeHtml(part)
        .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
        .replace(/\*\*\*(\S(?:.*?\S)?)\*\*\*/g, '<strong><em>$1</em></strong>')
        .replace(/\*\*(\S(?:.*?\S)?)\*\*|__(\S(?:.*?\S)?)__/g, (_, a, b) => `<strong>${a || b}</strong>`)
        .replace(/(^|[^\w*])\*([^\s*](?:[^*]*[^\s*])?)\*(?![\w*])/g, '$1<em>$2</em>')
        .replace(/(^|[^\w])_([^\s_](?:[^_]*[^\s_])?)_(?!\w)/g, '$1<em>$2</em>')
        .replace(/~~(.+?)~~/g, '<del>$1</del>');
    }).join('');
  }

  const listItem = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
  const tableRule = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
  const cells = (line) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));

  function markdown(source) {
    const lines = source.replace(/\r/g, '').split('\n');
    let html = '';
    let i = 0;
    const startsBlock = (n) => /^\s*(```|#{1,6}\s|>)/.test(lines[n]) || listItem.test(lines[n])
      || (lines[n].includes('|') && lines[n + 1]?.includes('|') && tableRule.test(lines[n + 1]));
    function list() {
      const [, indent, marker] = lines[i].match(listItem);
      const tag = /\d/.test(marker) ? 'ol' : 'ul';
      let out = tag === 'ol' ? `<ol start="${parseInt(marker, 10)}">` : '<ul>';
      let open = false;
      while (i < lines.length) {
        const match = lines[i].match(listItem);
        if (!match) {
          if (open && /^\s+\S/.test(lines[i]) && !/^\s*```/.test(lines[i])) { out += `<br>${inline(lines[i++].trim())}`; continue; }
          if (!lines[i].trim() && listItem.test(lines[i + 1] || '')) { i += 1; continue; }
          break;
        }
        if (match[1].length > indent.length) { out += list(); continue; }
        if (match[1].length < indent.length || /\d/.test(match[2]) !== (tag === 'ol')) break;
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
      if ((match = line.match(/^\s*```\s*([\w+#.-]*)/))) {
        const code = [];
        for (i += 1; i < lines.length && !/^\s*```\s*$/.test(lines[i]); i += 1) code.push(lines[i]);
        i += 1;
        html += `<div class="code"><div class="code-bar"><span>${escapeHtml(match[1] || 'code')}</span><button type="button" class="code-copy">Copy</button></div><pre><code>${escapeHtml(code.join('\n'))}</code></pre></div>`;
      } else if ((match = line.match(/^\s*(#{1,6})\s+(.*)$/))) {
        const level = Math.min(match[1].length + 1, 5);
        html += `<h${level}>${inline(match[2])}</h${level}>`;
        i += 1;
      } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
        html += '<hr>';
        i += 1;
      } else if (/^\s*>/.test(line)) {
        const quote = [];
        while (i < lines.length && /^\s*>/.test(lines[i])) quote.push(lines[i++].replace(/^\s*>\s?/, ''));
        html += `<blockquote>${markdown(quote.join('\n'))}</blockquote>`;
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
    file_list: { running: 'Checking files', done: 'Checked files' },
    file_read: { running: 'Reading full file', done: 'Read full file' },
    file_read_lines: { running: 'Reading file lines', done: 'Read file lines' },
    file_search: { running: 'Searching file', done: 'Searched file' },
    file_view_image: { running: 'Viewing image', done: 'Viewed image' },
    file_write: { running: 'Saving file', done: 'Saved file' },
    zip_list: { running: 'Listing ZIP contents', done: 'Listed ZIP contents' },
    zip_read: { running: 'Extracting ZIP file', done: 'Extracted ZIP file' },
    extract_zip: { running: 'Extracting ZIP file', done: 'Extracted ZIP file' },
    use_skill: { running: 'Use skill', done: 'Use skill' },
    read_skill_file: { running: 'Reading skill file', done: 'Read skill file' },
    list_skills: { running: 'Checking skills', done: 'Checked skills' },
    built_in: { running: 'Installing built in skills', done: 'Installed built in skills' },
    read_builtin: { running: 'Reading built in skills', done: 'Read built in skills' },
    search_skills: { running: 'Searching for skills', done: 'Found skills' },
    delete_skill: { running: 'Deleting skill', done: 'Deleted skill' },
    new_convo: { running: 'Starting new chat', done: 'Started new chat' },
    get_model: { running: 'Checking model', done: 'Checked model' },
    show_preview: { running: 'Building preview', done: 'Preview ready' },
    install_skill: { running: 'Installing skill', done: 'Installed skill' },
    deep_search: { running: 'Researching', done: 'Researched in depth' },
    browser_open: { running: 'Opening page', done: 'Opened page' },
    browser_screenshot: { running: 'Reading a shot', done: 'Read a shot' },
    browser_click: { running: 'Clicking element', done: 'Clicked element' },
    browser_scroll: { running: 'Scrolling', done: 'Scrolled page' },
    browser_press: { running: 'Pressing keys', done: 'Pressed keys' },
    browser_type: { running: 'Typing', done: 'Typed text' },
    reading: { running: 'Reading results', done: 'Read results' },
    web_search: { running: 'Searching the web', done: 'Searched the web' },
    web_fetch: { running: 'Reading page', done: 'Read a page' },
    web_extract: { running: 'Extracting details', done: 'Extracted details' },
    web_map: { running: 'Mapping site', done: 'Mapped the site' },
    web_crawl: { running: 'Crawling site', done: 'Crawled the site' },
    terminal: { running: 'Running a command', done: 'Ran a command' },
    install: { running: 'Installing tools', done: 'Installed tools' },
    download: { running: 'Downloading', done: 'Downloaded files' },
    linux: { running: 'Starting Linux', done: 'Started Linux' },
    read_file: { running: 'Reading a file', done: 'Read a file' },
    read_lines: { running: 'Reading lines', done: 'Read lines' },
    read_many: { running: 'Reading files', done: 'Read files' },
    list_dir: { running: 'Listing a folder', done: 'Listed a folder' },
    tree: { running: 'Listing the project', done: 'Listed the project' },
    file_info: { running: 'Checking a file', done: 'Checked a file' },
    search_text: { running: 'Searching code', done: 'Searched code' },
    search_regex: { running: 'Searching code', done: 'Searched code' },
    find_files: { running: 'Finding files', done: 'Found files' },
    find_definition: { running: 'Finding a definition', done: 'Looked up a definition' },
    find_usages: { running: 'Finding usages', done: 'Looked up usages' },
    create_file: { running: 'Creating a file', done: 'Created a file' },
    append_file: { running: 'Adding to a file', done: 'Added to a file' },
    replace_text: { running: 'Editing a file', done: 'Edited a file' },
    replace_lines: { running: 'Editing lines', done: 'Edited lines' },
    insert_lines: { running: 'Inserting lines', done: 'Inserted lines' },
    delete_lines: { running: 'Deleting lines', done: 'Deleted lines' },
    apply_patch: { running: 'Applying a patch', done: 'Applied a patch' },
    move_path: { running: 'Moving', done: 'Moved' },
    copy_path: { running: 'Copying', done: 'Copied' },
    delete_path: { running: 'Deleting', done: 'Deleted' },
    make_folder: { running: 'Creating a folder', done: 'Created a folder' },
    zip_path: { running: 'Zipping', done: 'Zipped' },
    unzip: { running: 'Unzipping', done: 'Unzipped' },
    run_code: { running: 'Running code', done: 'Ran code' },
    start_job: { running: 'Starting a job', done: 'Started a job' },
    list_jobs: { running: 'Checking jobs', done: 'Checked jobs' },
    job_logs: { running: 'Reading logs', done: 'Read logs' },
    view_image: { running: 'Looking at an image', done: 'Looked at an image' },
    browser_resize: { running: 'Resizing the screen', done: 'Resized the screen' },
    browser_run: { running: 'Using the browser', done: 'Used the browser' },
    playwright_script: { running: 'Running Playwright', done: 'Ran Playwright' },
    browser_zoom: { running: 'Zooming', done: 'Zoomed' },
    wait_job: { running: 'Waiting for a job', done: 'Waited for a job' },
    stop_job: { running: 'Stopping a job', done: 'Stopped a job' },
    run_tests: { running: 'Running tests', done: 'Ran tests' },
    lint: { running: 'Linting', done: 'Linted' },
    format_code: { running: 'Formatting', done: 'Formatted' },
    type_check: { running: 'Type checking', done: 'Type checked' },
    git_clone: { running: 'Cloning a repository', done: 'Cloned a repository' },
    git_status: { running: 'Checking git', done: 'Checked git status' },
    git_diff: { running: 'Reading changes', done: 'Read changes' },
    git_log: { running: 'Reading history', done: 'Read history' },
    git_commit: { running: 'Committing', done: 'Committed' },
    git_restore: { running: 'Restoring', done: 'Restored' },
    preview_url: { running: 'Getting preview link', done: 'Got preview link' },
    preview_check: { running: 'Checking the app', done: 'Checked the app' },
    task_list: { running: 'Updating the plan', done: 'Updated the plan' },
    ask_user: { running: 'Asking you', done: 'Asked you' },
    save_note: { running: 'Saving a note', done: 'Saved a note' },
    read_notes: { running: 'Reading notes', done: 'Read notes' },
  };

  function formatDuration(ms) {
    const seconds = Math.max(1, Math.round(ms / 1000));
    return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  }

  function stepTitle(name, status, elapsed, detail) {
    if (name === 'thinking') {
      if (status === 'done') return `Thought for ${formatDuration(elapsed)}`;
      if (status === 'failed') return 'Thinking failed';
      if (status === 'stopped') return 'Thinking stopped';
      return 'Thinking';
    }
    if (name === 'use_skill') {
      const label = detail ? `Use skill ${detail}` : 'Use skill';
      if (status === 'failed') return `${label} failed`;
      if (status === 'stopped') return `${label} stopped`;
      return label;
    }
    const titles = toolTitles[name];
    const running = titles?.running || name;
    if (status === 'running') return running;
    if (status === 'done') return titles?.done || name;
    if (status === 'stopped') return `${running} stopped`;
    return `${running} failed`;
  }

  // Collapsible list of the steps behind one reply.
  function createWork(before) {
    const root = document.createElement('div');
    root.className = 'work is-open is-running';
    root.innerHTML = '<button type="button" class="work-toggle" aria-expanded="true"><span>Working</span><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg></button><div class="work-body"><ol></ol></div>';
    const toggle = root.querySelector('button');
    const list = root.querySelector('ol');
    const items = new Map();
    let activeComment = null;
    const started = Date.now();
    const open = (value) => {
      root.classList.toggle('is-open', value);
      toggle.setAttribute('aria-expanded', String(value));
    };
    const setStatus = (entry, status) => {
      entry.item.dataset.status = status;
      const elapsed = Date.now() - entry.started;
      entry.title.textContent = stepTitle(entry.name, status, elapsed, entry.detail);
    };
    toggle.addEventListener('click', () => open(!root.classList.contains('is-open')));
    chat.insertBefore(root, before);
    return {
      step({ id, name, detail, output, thought, status = 'running' }) {
        let entry = items.get(id);
        if (!entry) {
          const item = document.createElement('li');
          const title = document.createElement('b');
          item.appendChild(title);
          if (detail) {
            const info = document.createElement('small');
            info.textContent = detail;
            item.appendChild(info);
          }
          list.appendChild(item);
          entry = { item, title, name, detail, started: Date.now() };
          items.set(id, entry);
          if (root.classList.contains('is-running')) open(true);
          else this.resume();
          scrollDown();
        } else if (detail && detail !== entry.detail) {
          entry.detail = detail;
          const info = entry.item.querySelector('small');
          if (info) info.textContent = detail;
        }
        setStatus(entry, status);
        if (thought) {
          if (!entry.thought) {
            // Same look as a step's output: closed until the arrow is tapped.
            const box = document.createElement('details');
            const summary = document.createElement('summary');
            const label = document.createElement('div');
            entry.thought = document.createElement('pre');
            entry.thought.className = 'thought';
            label.append(entry.title);
            summary.appendChild(label);
            box.append(summary, entry.thought);
            entry.item.appendChild(box);
          }
          entry.thought.append(thought);
        }
        if (output) {
          const box = document.createElement('details');
          const summary = document.createElement('summary');
          const label = document.createElement('div');
          const text = document.createElement('pre');
          // The step itself is the toggle; only a thin arrow marks it.
          label.append(...entry.item.childNodes);
          summary.appendChild(label);
          text.textContent = output;
          box.append(summary, text);
          entry.item.appendChild(box);
        }
      },
      // Keep an undecided text segment in Work until the stream proves it is the final answer.
      comment(text) {
        if (!activeComment) {
          const item = document.createElement('li');
          const note = document.createElement('div');
          note.className = 'chat-reply work-note';
          item.appendChild(note);
          list.appendChild(item);
          activeComment = { item, note };
        }
        render(activeComment.note, text);
        scrollDown();
      },
      commitComment() { activeComment = null; },
      clearComment() {
        activeComment?.item.remove();
        activeComment = null;
      },
      resume() {
        root.classList.add('is-running');
        toggle.firstChild.textContent = 'Working';
        open(true);
      },
      finish(outcome = 'done') {
        if (!root.classList.contains('is-running')) return;
        root.classList.remove('is-running');
        const status = outcome === 'stopped' ? 'stopped' : 'failed';
        for (const entry of items.values()) {
          if (entry.item.dataset.status === 'running') setStatus(entry, status);
        }
        toggle.firstChild.textContent = `Worked for ${formatDuration(Date.now() - started)}`;
        open(false);
      },
    };
  }

  async function request(messages, effort, onText, onStep, onTrace, onAsk, onPreview) {
    let resume = [];
    let page = '';
    let localImages = [];
    for (;;) {
      let next = null;
      let localCalls = null;
      // Only send what the chat endpoint reads. Steps power the restored UI; trace
      // and seen rebuild the model's earlier tool context on the server.
      const wire = messages.map(({ role, content, trace, seen }) => ({
        role,
        content,
        ...(Array.isArray(trace) && trace.length ? { trace } : {}),
        ...(typeof seen === 'string' && seen && { seen }),
      }));
      let localFiles = [];
      let localSkills = [];
      let agentsMd = '';
      if (window.hopeLocal) {
        try {
          [localFiles, localSkills, agentsMd] = await Promise.all([
            window.hopeLocal.catalogFiles(),
            window.hopeLocal.catalogSkills(),
            window.hopeLocal.agentsMd(),
          ]);
        } catch { /* local storage unavailable; server still works without catalogs */ }
      }
      const payload = {
        messages: wire, effort, resume, page,
        files: localFiles, skills: localSkills, agents_md: agentsMd,
        custom: window.hopeModel?.custom() || undefined,
        builtins: {
          read: messages.flatMap((m) => m.steps || []).filter((s) => s.name === 'read_builtin' && s.status === 'done').map((s) => s.detail || '').join(','),
          off: await window.hopeLocal?.builtinsOff().catch(() => []) || [],
        },
      };
      if (localImages.length) payload.local_images = localImages;
      const response = await fetch('/api/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(window.hopeWorkspace?.headers?.() || {}) },
        body: JSON.stringify(payload),
        credentials: 'same-origin',
        signal: controller?.signal,
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data?.error?.message || `Request failed (HTTP ${response.status}).`);
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop();
        for (const line of lines) {
          if (!line.startsWith('data:') || line.includes('[DONE]')) continue;
          const data = JSON.parse(line.slice(5));
          if (data.error) throw new Error(data.error.message);
          if (data.step) onStep?.(data.step);
          if (data.trace) onTrace?.(data.trace);
          if (data.ask) onAsk?.(data.ask);
          if (data.local) localCalls = data.local;
          if (data.resume) next = data;
          const text = data.choices?.[0]?.delta?.content;
          if (text) onText(text);
        }
      }
      if (localCalls && next) {
        // The browser owns Files and Skills: run these calls locally, then continue the same reply.
        if (!window.hopeLocal) throw new Error('Local Files and Skills are unavailable in this browser.');
        const shotText = 'Latest picture (browser screenshot or viewed image):';
        const maxImages = 6;
        const maxImageChars = 3200000;
        const base = [];
        const images = [];
        let imageChars = 0;
        for (const item of Array.isArray(next.resume) ? next.resume : []) {
          const content = item?.content;
          const url = Array.isArray(content) && content[0]?.text === shotText
            && typeof content[1]?.image_url?.url === 'string' && content[1].image_url.url.startsWith('data:image/')
            ? content[1].image_url.url : '';
          if (url) {
            // Carry earlier viewed images separately so the resume stays small and each image is sent once.
            if (images.length < maxImages && imageChars + url.length <= maxImageChars) {
              images.push(url);
              imageChars += url.length;
            }
            base.push({ ...item, content: '(older screenshot removed)' });
          } else {
            base.push(item);
          }
        }
        let inserted = 0;
        for (const item of localCalls) {
          if (controller?.signal.aborted) throw new Error('stopped');
          const startedAt = performance.now();
          const outcome = await window.hopeLocal.runTool(item.name, item.args || {}, item.payload);
          const detail = item.detail ?? item.step?.detail ?? '';
          let content = String(outcome.result ?? '');
          if (outcome.image) {
            if (images.length >= maxImages || imageChars + outcome.image.length > maxImageChars) {
              content += '\n[This image was not attached because too many images were sent at once. Call file_view_image again for it on its own.]';
            } else {
              images.push(outcome.image);
              imageChars += outcome.image.length;
            }
          }
          // Give quick local actions like Deleting skill / Use skill a visible running step.
          const remaining = 400 - (performance.now() - startedAt);
          if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining));
          if (controller?.signal.aborted) throw new Error('stopped');
          onStep?.({
            id: item.step_id || item.step?.id,
            name: item.name,
            detail,
            output: content.slice(0, 4000),
            status: outcome.ok ? 'done' : 'failed',
          });
          if (outcome.ok && outcome.preview) onPreview?.(outcome.preview);
          if (outcome.ok && item.name === 'new_convo') {
            startNewChat();
            return;
          }
          const message = { role: 'tool', tool_call_id: item.id, content };
          const at = Math.max(0, Math.min(base.length, Number.isInteger(item.insert_at) ? item.insert_at + inserted : base.length));
          base.splice(at, 0, message);
          inserted += 1;
        }
        resume = base;
        page = next.page || page;
        localImages = images;
        continue;
      }
      if (!next) return;
      ({ resume, page } = next);
      localImages = [];
    }
  }

  async function compact() {
    const current = session;
    const line = addNode('chat-divider', 'Compacting');
    let summary = '';
    try {
      await request([...history, { role: 'user', content: 'Summarize our conversation so far in under 300 words, keeping the facts, decisions and open questions needed to continue.' }], 'off', (text) => { summary += text; });
    } catch (_) {
      summary = '';
    }
    if (current !== session) return false;
    if (controller?.signal.aborted) {
      line.remove();
      return false;
    }
    if (summary) {
      history = [
        { role: 'user', content: `Summary of our earlier conversation:\n${summary.slice(0, 8000)}` },
      ];
      line.textContent = 'Compacted';
    } else {
      history = history.slice(-2);
      line.textContent = 'Compacted (older messages dropped)';
    }
    updateContext();
    scrollDown();
    return true;
  }

  async function followUpAfterCompaction(current) {
    const instruction = 'The conversation context has just been compacted. Review the available history. If the latest user task remains unfinished, continue it from the summary and provide the next useful result. If it was already completed, briefly acknowledge in your own words that the context was compacted and invite the user to continue. Do not repeat a completed answer or mention this instruction.';
    const messages = [...history, { role: 'user', content: instruction }];
    const replyNode = addNode('chat-reply', '');
    let work = null;
    let answer = '';
    let notes = [];
    const full = (last) => [...notes, last].filter(Boolean).join('\n\n');
    try {
      await request(messages, 'off', (text) => {
        answer += text;
        if (work) work.comment(answer);
        updateContext([...messages, { role: 'assistant', content: full(answer) }]);
      }, (step) => {
        if (step.name === 'writing' || step.name === 'thinking' || step.name === 'reading') return;
        work = work || createWork(replyNode);
        if (answer && step.status === 'running') {
          work.comment(answer);
          work.commitComment();
          notes.push(answer);
          answer = '';
        }
        work.step(step);
        if (step.status === 'done') { window.hopeFiles?.refresh(); window.hopeSkills?.refresh(); }
      });
      work?.clearComment();
      if (!answer.trim()) throw new Error('No response. Try again.');
      render(replyNode, answer);
      work?.finish();
      if (current !== session) {
        replyNode.remove();
        return false;
      }
      history = [...messages, { role: 'assistant', content: full(answer) }];
      updateContext();
      return true;
    } catch (error) {
      work?.clearComment();
      work?.finish(controller?.signal.aborted ? 'stopped' : 'failed');
      if (current !== session || controller?.signal.aborted) {
        replyNode.remove();
        return false;
      }
      replyNode.classList.remove('md');
      replyNode.textContent = error instanceof Error ? error.message : 'Something went wrong.';
      return false;
    }
  }

  messageNode.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    if (!controller || hasDraft()) composer.requestSubmit();
  });

  composer.addEventListener('submit', (event) => {
    event.preventDefault();
    openPanel(false);
    const message = messageNode.value.trim();
    if (controller && !hasDraft()) {
      controller.abort();
      return;
    }
    if (!hasDraft()) return;
    const sending = files;
    messageNode.value = '';
    setFiles([]);
    if (controller) {
      queue_.push({ message, files: sending });
      renderQueue();
    } else send(message, sending);
  });

  async function send(message, sending, hidden = false) {
    skipCard?.();
    let completed = false;
    let compacted = false;
    const current = session;
    setGenerating(true);
    const { signal } = controller;
    const effort = effortNode.value;

    if (sending.length) {
      const row = document.createElement('div');
      row.className = 'chat-attachments';
      for (const url of sending) {
        const thumb = thumbnail(url);
        thumb.className = 'chat-attachment';
        if (isVideoUrl(url)) thumb.addEventListener('click', () => (thumb.paused ? thumb.play() : thumb.pause()));
        row.appendChild(thumb);
      }
      chatEmpty.hidden = true;
      chat.appendChild(row);
      scrollDown();
    }
    if (message && !hidden) addNode('chat-user', message);
    const content = sending.length
      ? [{ type: 'text', text: message || `Describe ${sending.length > 1 ? 'these files' : isVideoUrl(sending[0]) ? 'this video' : 'this image'}.` },
        ...sending.map((url) => (isVideoUrl(url)
          ? { type: 'video_url', video_url: { url } }
          : { type: 'image_url', image_url: { url } }))]
      : message;
    // Only the newest attachments are resent, to keep requests small.
    if (sending.length) {
      history = history.map((item) => (Array.isArray(item.content)
        ? { ...item, content: `${item.content[0].text} [earlier attachment]` }
        : item));
    }
    const messages = [...history, { role: 'user', content, ...(hidden && { hidden }) }];

    const replyNode = addNode('chat-reply', '');
    updateContext(messages);
    let work = null;
    let answer = '';
    let typing = null;
    let shown = '';
    let finalizing = false;
    let notes = []; // commentary already moved into the steps
    const full = (last) => [...notes, last].filter(Boolean).join('\n\n');
    // Draw what has arrived, at most once per frame. No artificial typing delay.
    const type = () => {
      const stick = chat.scrollHeight - chat.scrollTop - chat.clientHeight < 60;
      typing = null;
      shown = answer;
      replyNode.classList.remove('is-waiting');
      render(replyNode, shown);
      updateContext([...messages, { role: 'assistant', content: full(shown) }]);
      if (stick) scrollDown();
    };
    // Stop keeps what has been shown so far.
    signal.addEventListener('abort', () => {
      window.cancelAnimationFrame(typing);
      typing = null;
      if (answer) {
        shown = answer;
        render(replyNode, shown);
      }
    });
    let trace = null;
    let ask = null;
    const previews = [];
    const steps = new Map(); // kept with the reply so they survive a reload
    // Everything the reply showed on screen, so the model knows what the person saw.
    const record = (content, problem) => {
      const list = [...steps.values()].filter((s) => s.name !== 'writing');
      const seen = [...list.filter((s) => !['thinking', 'reading'].includes(s.name) || s.status !== 'done' || problem)
        .slice(-30).map((s) => `- ${stepTitle(s.name, s.status === 'running' ? 'stopped' : s.status, 0, s.detail)}${s.detail && s.name !== 'use_skill' ? `: ${s.detail.slice(0, 100)}` : ''}`),
      ...(problem ? [problem] : [])].join('\n').slice(0, 2500);
      // Keep every step, including reasoning and reading, so the full trace survives a reload.
      return { role: 'assistant', content: content || (ask ? 'I asked you a question.' : previews.length ? 'Here is the preview.' : content), ...(ask && { ask }), ...(previews.length && { previews }), ...(trace && { trace }), ...(list.length && { steps: list }), ...(seen && { seen }) };
    };
    try {
      await request(messages, effort, (text) => {
        // Type it live in the reply; a following step moves it into the work list.
        answer += text;
        if (typing === null) typing = window.requestAnimationFrame(type);
      }, (step) => {
        if (step.name === 'writing' || (effort === 'off' && (step.name === 'thinking' || step.name === 'reading'))) return;
        work = work || createWork(replyNode);
        if (answer && step.status === 'running' && !step.thought) {
          work.comment(answer);
          work.commitComment();
          notes.push(answer);
          answer = '';
          window.cancelAnimationFrame(typing);
          typing = null;
          shown = '';
          replyNode.classList.remove('md');
          replyNode.replaceChildren();
        }
        work.step(step);
        const previous = steps.get(step.id) || {};
        steps.set(step.id, {
          ...previous,
          ...step,
          ...(step.thought && { thought: (previous.thought || '') + step.thought }),
          ...(step.output && { output: step.output }),
        });
        if (step.status === 'done') { window.hopeFiles?.refresh(); window.hopeSkills?.refresh(); }
      }, (value) => { trace = value; }, (value) => { ask = value; }, (value) => {
        previews.push(value);
        const card = window.hopePreview?.card(value);
        if (card) { replyNode.before(card); scrollDown(); }
      });
      finalizing = true;
      work?.clearComment();
      window.cancelAnimationFrame(typing);
      typing = null;
      if (signal.aborted) throw new Error('stopped');
      // A question card is a complete reply, even without any text.
      if (!answer.trim() && !ask && !previews.length) throw new Error('No response. Try again.');
      render(replyNode, answer || (ask ? 'I asked you a question.' : 'Here is the preview.'));
      replyNode.classList.remove('is-waiting');
      work?.finish();
      if (current !== session) return;
      history = [...messages, record(full(answer))];
      if (ask) questionCard(replyNode, ask, history[history.length - 1]);
      updateContext();
      // The server also caps a request at 200 messages.
      if (estimate(history) >= contextLimit - Math.min(maxOutput * 2, contextLimit / 4) || history.length >= 190) {
        compacted = await compact();
        if (signal.aborted) throw new Error('stopped');
        if (compacted) await followUpAfterCompaction(current);
        if (signal.aborted) throw new Error('stopped');
      }
      completed = true;
    } catch (error) {
      window.cancelAnimationFrame(typing);
      if (current !== session) return;
      updateContext();
      if (signal.aborted) {
        if (steering) {
          // Keep the interrupted turn so the next message can redirect it.
          if (!compacted) history = [...messages, record(full(shown) || '(interrupted)', 'The user interrupted this reply.')];
          if (!shown) replyNode.remove();
          updateContext();
          return;
        }
        if (compacted) {
          updateContext();
          return;
        }
        history = [...messages, record(full(shown) || '(stopped)', 'The user pressed Stop.')];
        if (!full(shown)) replyNode.textContent = 'Stopped.';
        updateContext();
        return;
      }
      replyNode.classList.remove('md');
      replyNode.textContent = error instanceof Error ? error.message : 'Something went wrong.';
      const failed = record(full(shown) || '(the reply failed)', `The reply failed. Error shown to the user: ${replyNode.textContent}`);
      history = [...messages, { ...failed, ...(!full(shown) && { error: replyNode.textContent }) }];
      updateContext();
      if (!hasDraft()) {
        messageNode.value = message;
        setFiles(sending);
      }
    } finally {
      work?.finish(signal.aborted ? 'stopped' : 'failed');
      replyNode.classList.remove('is-waiting');
      if (current === session) {
        setGenerating(false);
        const next = completed || steering;
        steering = false;
        if (next) sendNext();
      }
    }
  }

  function startNewChat() {
    session += 1; // ignore any pending aborted send so it cannot save the old chat
    controller?.abort();
    history = [];
    try { localStorage.removeItem(CHAT_KEY); } catch { /* storage blocked */ }
    location.reload();
  }
  byId('new-chat').addEventListener('click', startNewChat);
  window.hopeContext = (limit) => { contextLimit = limit || 1048576; updateContext(); };
  window.hopeChatState = () => ({
    effort: effortNode.value,
    effort_label: (byId('effort-label')?.textContent || '').replace(/^Reasoning:\s*/, ''),
    context_limit: contextLimit,
    context_used: estimate(history),
  });
  window.addEventListener('pageshow', (e) => { if (e.persisted) restoreChat(); });
  // Wait for every deferred script (including preview.js) to attach before restoring cards.
  if (document.readyState === 'complete') window.setTimeout(restoreChat, 0);
  else window.addEventListener('DOMContentLoaded', () => window.setTimeout(restoreChat, 0), { once: true });

  window.addEventListener('pagehide', () => {
    session += 1;
    controller?.abort();
    openPanel(false);
    history = [];
    chat.replaceChildren(chatEmpty);
    chatEmpty.hidden = false;
    messageNode.value = '';
    setFiles([]);
    queue_ = [];
    steering = false;
    renderQueue();
    controller = null;
    syncButton();
    updateContext();
  });
})();
