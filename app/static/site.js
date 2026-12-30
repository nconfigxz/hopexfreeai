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
  const preview = byId('attachment-preview');
  const effortNode = byId('effort');
  const contextBar = byId('context-bar');
  const contextLabel = byId('context-label');
  const contextLimit = 262144; // estimated tokens per web chat
  let history = []; // memory only, so leaving the page ends the chat
  let image = null;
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

  function setGenerating(active) {
    controller = active ? new AbortController() : null;
    sendButton.textContent = active ? 'Stop' : 'Send';
    sendButton.classList.toggle('is-stop', active);
  }

  function estimate(messages) {
    let total = 0;
    for (const { content } of messages) {
      for (const part of Array.isArray(content) ? content : [{ type: 'text', text: content }]) {
        total += part.type === 'text' ? Math.ceil(part.text.length / 3) : 1024;
      }
    }
    return total;
  }

  function updateContext(messages = history) {
    const percent = Math.min(100, Math.ceil((estimate(messages) / contextLimit) * 100));
    contextBar.value = percent;
    const short = (count) => (count < 1000 ? String(count) : `${Number((count / 1000).toFixed(1))}k`);
    contextLabel.textContent = `${short(estimate(messages))} / ${Math.floor(contextLimit / 1000)}k`;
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

  function setImage(value) {
    image = value;
    attachment.hidden = !value;
    if (value) preview.src = value;
    else preview.removeAttribute('src');
  }

  byId('attach').addEventListener('click', () => imageInput.click());
  byId('attachment-remove').addEventListener('click', () => setImage(null));
  imageInput.addEventListener('change', () => {
    const file = imageInput.files[0];
    imageInput.value = '';
    if (!file || !file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => {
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
        setImage(canvas.toDataURL('image/jpeg', 0.7));
      };
      source.onerror = () => addNode('chat-reply', 'That image format is not supported.');
      source.src = reader.result;
    };
    reader.readAsDataURL(file);
  });

  const toolTitles = {
    web_search: { running: 'Searching the web', done: 'Searched the web' },
    web_fetch: { running: 'Reading page', done: 'Read a page' },
    web_extract: { running: 'Extracting details', done: 'Extracted details' },
    web_map: { running: 'Mapping site', done: 'Mapped the site' },
    web_crawl: { running: 'Crawling site', done: 'Crawled the site' },
  };

  function formatDuration(ms) {
    const seconds = Math.max(1, Math.round(ms / 1000));
    return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  }

  function stepTitle(name, status, elapsed) {
    if (name === 'thinking') {
      if (status === 'done') return `Thought for ${formatDuration(elapsed)}`;
      if (status === 'failed') return 'Thinking failed';
      if (status === 'stopped') return 'Thinking stopped';
      return 'Thinking';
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
    const started = Date.now();
    const open = (value) => {
      root.classList.toggle('is-open', value);
      toggle.setAttribute('aria-expanded', String(value));
    };
    const setStatus = (entry, status) => {
      entry.item.dataset.status = status;
      const elapsed = Date.now() - entry.started;
      entry.title.textContent = stepTitle(entry.name, status, elapsed);
    };
    toggle.addEventListener('click', () => open(!root.classList.contains('is-open')));
    chat.insertBefore(root, before);
    return {
      step({ id, name, detail, status = 'running' }) {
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
          entry = { item, title, name, started: Date.now() };
          items.set(id, entry);
          if (root.classList.contains('is-running')) open(true);
          else this.resume();
          scrollDown();
        }
        setStatus(entry, status);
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

  async function request(messages, effort, onText, onStep) {
    const response = await fetch('/api/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages, effort }),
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
        const text = data.choices?.[0]?.delta?.content;
        if (text) onText(text);
      }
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
    if (current !== session) return;
    if (controller?.signal.aborted) {
      line.remove();
      return;
    }
    if (summary) {
      history = [
        { role: 'user', content: `Summary of our earlier conversation:\n${summary.slice(0, 8000)}` },
        { role: 'assistant', content: 'Understood.' },
      ];
      line.textContent = 'Compacted';
    } else {
      history = history.slice(-2);
      line.textContent = 'Compacted (older messages dropped)';
    }
    updateContext();
    scrollDown();
  }

  messageNode.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    if (!controller) composer.requestSubmit();
  });

  composer.addEventListener('submit', async (event) => {
    event.preventDefault();
    openPanel(false);
    if (controller) {
      controller.abort();
      return;
    }
    const message = messageNode.value.trim();
    const picture = image;
    if (!message && !picture) return;
    const current = session;
    setGenerating(true);
    const { signal } = controller;
    messageNode.value = '';
    setImage(null);

    const bubble = addNode('chat-user', message);
    if (picture) {
      const thumb = document.createElement('img');
      thumb.src = picture;
      thumb.alt = 'Attached image';
      thumb.addEventListener('load', scrollDown);
      bubble.prepend(thumb);
    }
    const content = picture
      ? [{ type: 'text', text: message || 'Describe this image.' }, { type: 'image_url', image_url: { url: picture } }]
      : message;
    // Only the newest image is resent, to keep requests small.
    if (picture) {
      history = history.map((item) => (Array.isArray(item.content)
        ? { role: item.role, content: `${item.content[0].text} [earlier image]` }
        : item));
    }
    const messages = [...history, { role: 'user', content }];

    const replyNode = addNode('chat-reply is-waiting', '');
    updateContext(messages);
    let work = null;
    let answer = '';
    let queue = [];
    let typing = null;
    const type = () => {
      const stick = chat.scrollHeight - chat.scrollTop - chat.clientHeight < 60;
      const piece = document.createElement('span');
      piece.textContent = queue.splice(0, Math.max(1, Math.ceil(queue.length / 150))).join('');
      replyNode.appendChild(piece);
      updateContext([...messages, { role: 'assistant', content: replyNode.textContent }]);
      if (stick) scrollDown();
      typing = queue.length ? window.setTimeout(type, 22) : null;
    };
    // Stop keeps what has been shown so far.
    signal.addEventListener('abort', () => {
      window.clearTimeout(typing);
      typing = null;
      queue = [];
    });
    try {
      await request(messages, effortNode.value, (text) => {
        work?.finish();
        answer += text;
        replyNode.classList.remove('is-waiting');
        queue.push(...Array.from(text));
        if (typing === null) type();
      }, (step) => {
        work = work || createWork(replyNode);
        work.step(step);
        replyNode.classList.add('is-waiting');
      });
      while (typing !== null && !signal.aborted) await new Promise((done) => window.setTimeout(done, 30));
      if (signal.aborted) throw new Error('stopped');
      if (!answer) throw new Error('No response. Try again.');
      replyNode.textContent = answer; // collapse the per-step spans
      if (current !== session) return;
      history = [...messages, { role: 'assistant', content: answer }];
      updateContext();
      // The server also caps a request at 200 messages.
      if (estimate(history) >= contextLimit - 12000 || history.length >= 190) await compact();
    } catch (error) {
      window.clearTimeout(typing);
      if (current !== session) return;
      updateContext();
      if (signal.aborted) {
        const shown = replyNode.textContent;
        if (shown) history = [...messages, { role: 'assistant', content: shown }];
        else replyNode.textContent = 'Stopped.';
        updateContext();
        return;
      }
      replyNode.textContent = error instanceof Error ? error.message : 'Something went wrong.';
      messageNode.value = message;
      setImage(picture);
    } finally {
      work?.finish(signal.aborted ? 'stopped' : 'failed');
      replyNode.classList.remove('is-waiting');
      setGenerating(false);
    }
  });

  window.addEventListener('pagehide', () => {
    session += 1;
    controller?.abort();
    openPanel(false);
    history = [];
    chat.replaceChildren(chatEmpty);
    chatEmpty.hidden = false;
    messageNode.value = '';
    setImage(null);
    updateContext();
  });
})();
