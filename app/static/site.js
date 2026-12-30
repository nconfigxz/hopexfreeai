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

  const composer = document.getElementById('composer');
  const messageNode = document.getElementById('message');
  const sendButton = document.getElementById('send');
  const reply = document.getElementById('reply');
  const replyText = document.getElementById('reply-text');
  const replyEmpty = document.getElementById('reply-empty');

  messageNode.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    composer.requestSubmit();
  });

  composer.addEventListener('submit', async (event) => {
    event.preventDefault();
    const message = messageNode.value.trim();
    if (!message || sendButton.disabled) return;
    sendButton.disabled = true;
    messageNode.value = '';
    replyText.textContent = '';
    replyEmpty.hidden = true;
    reply.classList.add('is-waiting');
    reply.setAttribute('aria-busy', 'true');
    let queue = [];
    let typing = null;
    const type = () => {
      const count = Math.max(1, Math.ceil(queue.length / 60));
      const piece = document.createElement('span');
      piece.textContent = queue.splice(0, count).join('');
      replyText.appendChild(piece);
      reply.scrollTop = reply.scrollHeight;
      typing = queue.length ? window.setTimeout(type, 16) : null;
    };
    try {
      const response = await fetch('/api/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message }),
        credentials: 'same-origin',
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
          const text = data.choices?.[0]?.delta?.content;
          if (!text) continue;
          reply.classList.remove('is-waiting');
          queue.push(...(text.match(/\s*\S{1,4}|\s+/g) || []));
          if (typing === null) type();
        }
      }
      while (typing !== null) await new Promise((done) => window.setTimeout(done, 30));
      if (!replyText.textContent) replyText.textContent = 'No response. Try again.';
    } catch (error) {
      window.clearTimeout(typing);
      queue = [];
      replyText.textContent = error instanceof Error ? error.message : 'Something went wrong.';
      messageNode.value = message;
    } finally {
      reply.classList.remove('is-waiting');
      reply.setAttribute('aria-busy', 'false');
      sendButton.disabled = false;
    }
  });
})();
