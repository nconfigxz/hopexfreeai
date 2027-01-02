// Offline previews: build local specs, render chat cards, and open the sandboxed preview screen.
(() => {
  const MAX_HTML = 2_500_000;
  const MAX_FILES = 64;
  const MAX_FILE_CHARS = 1_500_000;
  const MAX_TOTAL_CHARS = 4_000_000;
  const el = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children); return node; };
  const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
  const textOf = (value, max = 500) => {
    const clean = String(value ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim();
    return clean.slice(0, max);
  };
  const safeColor = (value) => {
    const color = String(value || '').trim();
    if (!color || color.length > 40 || /[;{}<>]|url\(/i.test(color)) return '';
    try { return CSS.supports('color', color) ? color : ''; } catch { return ''; }
  };
  const esc = (value) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const OFFLINE_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'";
  const STORAGE_SHIM = `<script>for (const key of ['localStorage', 'sessionStorage']) { try { window[key].length; } catch { const data = new Map(); Object.defineProperty(window, key, { value: { getItem: (k) => data.has(String(k)) ? data.get(String(k)) : null, setItem: (k, v) => { data.set(String(k), String(v)); }, removeItem: (k) => { data.delete(String(k)); }, clear: () => data.clear(), key: (i) => [...data.keys()][i] ?? null, get length() { return data.size; } } }); } }</scr` + `ipt>`;
  const injectOfflineCsp = (html) => {
    const meta = `<meta http-equiv="Content-Security-Policy" content="${esc(OFFLINE_CSP)}">${STORAGE_SHIM}`;
    if (/<head\b[^>]*>/i.test(html)) return html.replace(/<head\b[^>]*>/i, `$&${meta}`);
    if (/<html\b[^>]*>/i.test(html)) return html.replace(/<html\b[^>]*>/i, `$&<head>${meta}</head>`);
    return meta + html;
  };
  const extOf = (path) => String(path || '').split('.').pop().toLowerCase();
  const cleanPath = (raw) => {
    const value = String(raw || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
    if (!value || value.length > 500 || /[\x00-\x1f\x7f]/.test(value)) throw new Error('Invalid preview file path.');
    const parts = value.split('/');
    if (parts.some((part) => !part || part === '.' || part === '..')) throw new Error(`Invalid preview file path: ${value}`);
    return parts.join('/');
  };
  const dirname = (path) => path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
  const resolvePath = (basePath, ref) => {
    try {
      const clean = String(ref || '').split(/[?#]/)[0].trim();
      if (!clean) return '';
      const combined = clean.startsWith('/') ? clean.slice(1) : [dirname(basePath), clean].filter(Boolean).join('/');
      const parts = [];
      for (const part of combined.split('/')) {
        if (!part || part === '.') continue;
        if (part === '..') parts.pop(); else parts.push(part);
      }
      return parts.join('/');
    } catch { return ''; }
  };
  const external = (ref) => /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(String(ref || '').trim()) && !/^data:/i.test(String(ref || '').trim());

  const MIME = { html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav', woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', otf: 'font/otf' };

  async function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Could not read that file.'));
      reader.readAsDataURL(blob);
    });
  }

  function assetUrl(path, value) {
    const raw = String(value ?? '');
    if (/^data:/i.test(raw)) return raw;
    if (extOf(path) === 'svg') return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(raw)}`;
    const mime = MIME[extOf(path)] || 'application/octet-stream';
    return `data:${mime};base64,${btoa(unescape(encodeURIComponent(raw)))}`;
  }

  function cssWithAssets(css, basePath, files, seen = new Set()) {
    let out = String(css || '');
    out = out.replace(/@import\s+(?:url\(\s*)?["']?([^"')\s]+)["']?\s*\)?\s*;/gi, (full, ref) => {
      if (external(ref)) return full;
      const target = resolvePath(basePath, ref);
      if (!target || !files.has(target) || seen.has(target)) return full;
      seen.add(target);
      return cssWithAssets(files.get(target), target, files, seen);
    });
    out = out.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (full, quote, ref) => {
      if (external(ref) || /^#/.test(ref)) return full;
      const target = resolvePath(basePath, ref);
      if (!target || !files.has(target)) return full;
      return `url("${assetUrl(target, files.get(target))}")`;
    });
    return out;
  }

  function bundleHtml(html, basePath, files) {
    let out = String(html || '');
    out = out.replace(/<link\b[^>]*>/gi, (tag) => {
      if (!/\brel\s*=\s*["']?[^"'>]*stylesheet/i.test(tag)) return tag;
      const match = tag.match(/\bhref\s*=\s*["']([^"']+)["']/i);
      if (!match || external(match[1])) return tag;
      const target = resolvePath(basePath, match[1]);
      if (!target || !files.has(target)) return tag;
      return `<style data-preview-from="${esc(target)}">\n${cssWithAssets(files.get(target), target, files)}\n</style>`;
    });
    out = out.replace(/<script\b([^>]*?)\bsrc\s*=\s*["']([^"']+)["']([^>]*)>\s*<\/script>/gi, (full, before, ref, after) => {
      if (external(ref)) return full;
      const target = resolvePath(basePath, ref);
      if (!target || !files.has(target)) return full;
      const attrs = (before + ' ' + after).replace(/\s+/g, ' ').trim();
      return `<script${attrs ? ' ' + attrs : ''}>\n${String(files.get(target)).replace(/<\/script/gi, '<\\/script')}\n</script>`;
    });
    out = out.replace(/<style\b([^>]*)>([\s\S]*?)<\/style>/gi, (full, attrs, css) => `<style${attrs}>${cssWithAssets(css, basePath, files)}</style>`);
    out = out.replace(/\b(src|poster)\s*=\s*["']([^"']+)["']/gi, (full, attr, ref) => {
      if (external(ref) || /^#/.test(ref)) return full;
      const target = resolvePath(basePath, ref);
      if (!target || !files.has(target)) return full;
      return `${attr}="${assetUrl(target, files.get(target))}"`;
    });
    return out;
  }

  function composeDocument(html, css, js) {
    const source = String(html || '');
    const full = /<html[\s>]/i.test(source) || /<!doctype/i.test(source);
    let out = full ? source : `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>${source}</body></html>`;
    if (String(css || '').trim()) {
      const tag = `<style>\n${css}\n</style>`;
      if (/<\/head>/i.test(out)) out = out.replace(/<\/head>/i, `${tag}</head>`);
      else if (/<html[^>]*>/i.test(out)) out = out.replace(/<html[^>]*>/i, `$&<head>${tag}</head>`);
      else out = tag + out;
    }
    if (String(js || '').trim()) {
      const tag = `<script>\n${String(js).replace(/<\/script/gi, '<\\/script')}\n</script>`;
      if (/<\/body>/i.test(out)) out = out.replace(/<\/body>/i, `${tag}</body>`);
      else out += tag;
    }
    return out;
  }

  function markdownHtml(source) {
    const lines = String(source || '').replace(/\r\n?/g, '\n').split('\n');
    const inline = (value) => esc(value)
      .replace(/`([^`]+)`/g, (_, code) => `<code>${code}</code>`)
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*]+)\*/g, '<em>$1</em>')
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, href) => /^(https?:|mailto:)/i.test(href) ? `<span class="md-link">${label}</span>` : `<a href="${esc(href)}">${label}</a>`);
    let html = '';
    let inCode = false;
    let code = [];
    let list = null;
    const closeList = () => { if (list) { html += `</${list}>`; list = null; } };
    const flushCode = () => { html += `<pre><code>${esc(code.join('\n'))}</code></pre>`; code = []; };
    for (const raw of lines) {
      const line = raw.replace(/\s+$/, '');
      if (/^\s*```/.test(line)) {
        if (inCode) { flushCode(); inCode = false; } else { closeList(); inCode = true; code = []; }
        continue;
      }
      if (inCode) { code.push(raw); continue; }
      if (!line.trim()) { closeList(); continue; }
      let match;
      if ((match = line.match(/^(#{1,4})\s+(.*)$/))) {
        closeList();
        const level = match[1].length;
        html += `<h${level}>${inline(match[2])}</h${level}>`;
      } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
        closeList(); html += '<hr>';
      } else if ((match = line.match(/^\s*[-*+]\s+(.*)$/))) {
        if (list !== 'ul') { closeList(); list = 'ul'; html += '<ul>'; }
        html += `<li>${inline(match[1])}</li>`;
      } else if ((match = line.match(/^\s*\d+[.)]\s+(.*)$/))) {
        if (list !== 'ol') { closeList(); list = 'ol'; html += '<ol>'; }
        html += `<li>${inline(match[1])}</li>`;
      } else if ((match = line.match(/^\s*>\s?(.*)$/))) {
        closeList(); html += `<blockquote>${inline(match[1])}</blockquote>`;
      } else {
        closeList(); html += `<p>${inline(line)}</p>`;
      }
    }
    if (inCode) flushCode();
    closeList();
    return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>
      :root{color-scheme:light}html,body{margin:0;background:#fff;color:#111}
      body{max-width:760px;margin:0 auto;padding:28px 22px 48px;font:16px/1.65 Inter,ui-sans-serif,system-ui,-apple-system,sans-serif}
      h1,h2,h3,h4{line-height:1.2;margin:1.25em 0 .5em;font-weight:650}
      h1{font-size:1.8em}h2{font-size:1.45em}h3{font-size:1.2em}
      p{margin:.7em 0}hr{border:0;border-top:1px solid #e5e5e5;margin:1.4em 0}
      blockquote{margin:.8em 0;padding:.2em 0 .2em 14px;border-left:3px solid #ddd;color:#555}
      code{font:0.9em ui-monospace,Menlo,Consolas,monospace;background:#f4f4f4;padding:2px 5px;border-radius:5px}
      pre{margin:1em 0;padding:12px;background:#f6f6f6;border-radius:9px;overflow:auto}
      pre code{background:none;padding:0}ul,ol{margin:.6em 0;padding-left:1.4em}li{margin:.25em 0}
      a{color:#111;text-decoration:underline}.md-link{text-decoration:underline;text-underline-offset:2px}
    </style></head><body>${html}</body></html>`;
  }

  function codeHtml(source, name) {
    return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>
      html,body{margin:0;background:#fff;color:#111}body{padding:16px;font:13px/1.55 ui-monospace,Menlo,Consolas,monospace}
      pre{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}code{font:inherit}
    </style></head><body><pre><code>${esc(source)}</code></pre></body></html>`;
  }

  function imageHtml(src, alt) {
    return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>
      html,body{margin:0;min-height:100%;background:#fff;color:#111}
      body{display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box;min-height:100dvh}
      img{max-width:100%;max-height:100%;object-fit:contain;display:block}
    </style></head><body><img src="${esc(src)}" alt="${esc(alt)}"></body></html>`;
  }

  async function fromLocalFile(args) {
    const wantedId = String(args.file_id || '').trim();
    let file = wantedId ? await window.hopeLocal.getFile(wantedId) : null;
    if (!file && args.path) {
      const wanted = cleanPath(args.path);
      const rows = await window.hopeLocal.listFiles();
      file = rows.find((item) => item.name === wanted) || rows.find((item) => item.name.toLowerCase() === wanted.toLowerCase());
    }
    if (!file) throw new Error('That file is not in the user\'s browser Files.');
    const name = file.name;
    const ext = extOf(name);
    const type = String(file.type || '').toLowerCase();
    if (ext === 'html' || ext === 'htm' || type.includes('html')) return { kind: 'html', html: composeDocument(await file.blob.text(), args.css || '', args.js || ''), title: args.title || name, badge: args.badge || 'HTML' };
    if (ext === 'md' || ext === 'markdown' || type.includes('markdown')) return { kind: 'markdown', html: markdownHtml(await file.blob.text()), title: args.title || name, badge: args.badge || 'Markdown' };
    if (ext === 'svg' || type.includes('svg')) return { kind: 'svg', html: imageHtml(await blobToDataUrl(file.blob), name), title: args.title || name, badge: args.badge || 'SVG' };
    if (type.startsWith('image/')) return { kind: 'image', html: imageHtml(await blobToDataUrl(file.blob), name), title: args.title || name, badge: args.badge || 'Image' };
    if (ext === 'zip' || type.includes('zip')) throw new Error('ZIP files are not previewed directly. Extract an HTML or Markdown file first.');
    const text = await file.blob.text();
    if (!text.includes('\0')) return { kind: 'text', html: codeHtml(text, name), title: args.title || name, badge: args.badge || ext.toUpperCase() || 'Text' };
    throw new Error('This file cannot be previewed offline. Use HTML, Markdown, SVG or an image.');
  }

  async function build(args) {
    if (!window.hopeLocal?.savePreview) throw new Error('Local preview storage is unavailable.');
    const input = args && typeof args === 'object' ? args : {};
    let kind = 'html';
    let html = '';
    let inferredTitle = 'Preview';
    let defaultBadge = 'HTML';

    const filesInput = input.files;
    const hasFiles = filesInput && typeof filesInput === 'object' && Object.keys(filesInput).length > 0;
    if (input.path || input.file_id) {
      const fileResult = await fromLocalFile(input);
      kind = fileResult.kind; html = fileResult.html; inferredTitle = fileResult.title; defaultBadge = fileResult.badge;
    } else if (typeof input.markdown === 'string' && input.markdown.trim()) {
      kind = 'markdown'; html = markdownHtml(input.markdown); inferredTitle = 'Preview'; defaultBadge = 'Markdown';
    } else if (hasFiles) {
      const entries = Array.isArray(filesInput)
        ? filesInput.map((item) => [item?.path, item?.content])
        : Object.entries(filesInput);
      if (entries.length > MAX_FILES) throw new Error(`A preview can include up to ${MAX_FILES} files.`);
      const files = new Map();
      let total = 0;
      for (const [rawPath, rawContent] of entries) {
        const path = cleanPath(rawPath);
        const content = String(rawContent ?? '');
        if (content.length > MAX_FILE_CHARS) throw new Error(`${path} is larger than the offline preview limit.`);
        total += content.length;
        if (total > MAX_TOTAL_CHARS) throw new Error('Those project files are too large for an offline preview.');
        files.set(path, content);
      }
      const entry = cleanPath(input.entry || (files.has('index.html') ? 'index.html' : [...files.keys()].find((p) => /\.html?$/i.test(p)) || 'index.html'));
      if (!files.has(entry)) throw new Error(`Preview entry ${entry} is not in files. Add index.html or pass entry.`);
      kind = 'project';
      html = composeDocument(bundleHtml(files.get(entry), entry, files), input.css || '', input.js || '');
      inferredTitle = entry;
      defaultBadge = 'Web app';
    } else if (typeof input.html === 'string' && input.html.length) {
      kind = 'html';
      html = composeDocument(input.html, input.css || '', input.js || '');
      defaultBadge = 'HTML';
    } else {
      throw new Error('Provide html, markdown, files with entry, path or file_id to preview.');
    }

    html = injectOfflineCsp(html);
    if (html.length > MAX_HTML) throw new Error('That preview is too large for the offline viewer.');
    const viewport = ['auto', 'phone', 'desktop'].includes(input.viewport) ? input.viewport : 'auto';
    const theme = input.theme === 'dark' ? 'dark' : 'light';
    const title = textOf(input.title, 80) || textOf(inferredTitle, 80) || 'Preview';
    const description = textOf(input.description, 220) || (kind === 'project' ? 'Offline web project preview' : kind === 'markdown' ? 'Offline Markdown preview' : 'Offline preview');
    const badge = textOf(input.badge, 24) || defaultBadge;
    const heightRaw = Number(input.height);
    const height = Number.isFinite(heightRaw) ? Math.max(160, Math.min(720, Math.round(heightRaw))) : 260;
    const record = {
      id: newId(),
      kind,
      title,
      description,
      badge,
      viewport,
      theme,
      background: safeColor(input.background),
      accent: safeColor(input.accent),
      height,
      controls: input.controls !== false,
      html,
      updated: Date.now(),
    };
    await window.hopeLocal.savePreview(record);
    return record;
  }

  function card(meta) {
    const button = el('button', { type: 'button', className: 'chat-preview' });
    button.innerHTML = `<span class="chat-preview-icon" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="14" rx="2"/><path d="M3 8h18M8 21h8M12 18v3"/></svg></span><span class="chat-preview-copy"><b></b><small></small></span><em class="chat-preview-badge"></em><svg class="chat-preview-arrow" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>`;
    button.querySelector('b').textContent = meta.title || 'Preview';
    button.querySelector('small').textContent = meta.description || 'Tap to open preview';
    button.querySelector('.chat-preview-badge').textContent = meta.badge || 'Preview';
    button.setAttribute('aria-label', `Open preview: ${meta.title || 'Preview'}`);
    button.addEventListener('click', async () => {
      try {
        const record = await window.hopeLocal.getPreview(meta.id);
        if (!record) throw new Error('That preview is no longer saved.');
        open(record);
      } catch (error) {
        open({ id: meta.id || '', kind: 'html', title: meta.title || 'Preview', description: meta.description || '', badge: meta.badge || 'Preview', viewport: 'auto', theme: 'light', background: '', accent: '', height: 260, controls: false, html: codeHtml(error instanceof Error ? error.message : 'Preview unavailable.', 'Preview') });
      }
    });
    return button;
  }

  function open(record) {
    const existing = document.querySelector('dialog.preview-screen');
    if (existing) existing.remove();
    const dialog = el('dialog', { className: 'preview-screen' });
    let closing = false;
    let toastTimer = 0;
    const shut = () => {
      if (!dialog.open || closing) return;
      closing = true;
      dialog.classList.add('is-closing');
      window.setTimeout(() => { dialog.classList.remove('is-closing'); dialog.close(); }, 190);
    };
    const closeBtn = el('button', { type: 'button', className: 'preview-back', 'aria-label': 'Back', onclick: shut });
    closeBtn.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>';
    closeBtn.setAttribute('aria-label', 'Back');
    const title = el('span', { className: 'preview-title' },
      el('b', { textContent: record.title || 'Preview' }), el('small', { textContent: 'Offline preview' }));
    const tools = el('div', { className: 'preview-tools' });
    const wrap = el('div', { className: 'preview-frame-wrap' });
    const stage = el('div', { className: 'preview-stage' }, wrap);
    let device = record.viewport === 'phone' ? 'phone' : record.viewport === 'desktop' ? 'desktop' : 'auto';
    const setDevice = (value) => {
      device = value;
      wrap.dataset.device = value;
      for (const button of tools.querySelectorAll('.preview-device')) button.setAttribute('aria-pressed', String(button.dataset.device === value));
    };
    let iframe = null;
    let sent = false;
    const sendHtml = () => {
      if (!iframe?.contentWindow) return;
      iframe.contentWindow.postMessage({ type: 'hope-preview', html: record.html || '' }, '*');
      sent = true;
    };
    const onMessage = (event) => {
      if (!iframe || event.source !== iframe.contentWindow) return;
      if (event.data?.type === 'hope-preview-ready') sendHtml();
    };
    window.addEventListener('message', onMessage);
    const createFrame = () => {
      sent = false;
      iframe = el('iframe', { className: 'preview-frame', title: record.title || 'Preview' });
      iframe.setAttribute('sandbox', 'allow-scripts allow-forms allow-modals');
      iframe.setAttribute('referrerpolicy', 'no-referrer');
      iframe.addEventListener('load', () => {
        window.setTimeout(() => { if (!sent) sendHtml(); }, 40);
      });
      wrap.replaceChildren(iframe);
      iframe.src = '/preview-shell';
    };
    if (record.controls !== false) {
      const phone = el('button', { type: 'button', className: 'ws-icon preview-device', title: 'Phone preview', 'aria-label': 'Phone preview' });
      phone.dataset.device = 'phone';
      phone.innerHTML = '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="2" width="12" height="20" rx="2"/><path d="M11 18h2"/></svg>';
      phone.onclick = () => setDevice('phone');
      const desktop = el('button', { type: 'button', className: 'ws-icon preview-device', title: 'Desktop preview', 'aria-label': 'Desktop preview' });
      desktop.dataset.device = 'desktop';
      desktop.innerHTML = '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></svg>';
      desktop.onclick = () => setDevice('desktop');
      const reload = el('button', { type: 'button', className: 'ws-icon', title: 'Reload preview', 'aria-label': 'Reload preview', onclick: createFrame });
      reload.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>';
      tools.append(phone, desktop, reload);
    }
    const bar = el('div', { className: 'preview-bar' }, closeBtn, title, tools);
    const toast = el('div', { className: 'preview-toast', role: 'status', textContent: 'External links and CDN files do not load here.' });
    dialog.append(bar, stage, toast);
    dialog.addEventListener('cancel', (event) => { event.preventDefault(); shut(); });
    dialog.addEventListener('close', () => {
      window.removeEventListener('message', onMessage);
      window.clearTimeout(toastTimer);
      dialog.remove();
    });
    document.body.append(dialog);
    dialog.showModal();
    setDevice(device);
    createFrame();
    toastTimer = window.setTimeout(() => toast.remove(), 2600);
  }

  window.hopePreview = { build, card, open };
})();
