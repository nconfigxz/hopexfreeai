// Files sheet: local-first tree, upload indicator, previews, edits and ZIP export.
(() => {
  const byId = (id) => document.getElementById(id);
  const local = () => window.hopeLocal;
  const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };
  const paths = {
    Upload: '<path d="M12 16V4M7 9l5-5 5 5M5 20h14"/>',
    'New file': '<path d="M14 3H6v18h12V7zM12 11v6M9 14h6"/>',
    'New folder': '<path d="M3 6h6l2 2h10v11H3zM12 11v5M9.5 13.5h5"/>',
    'Download ZIP': '<path d="M12 4v12M7 11l5 5 5-5M5 20h14"/>',
    Rename: '<path d="M4 20l1-4L16 5l3 3L8 19zM14 7l3 3"/>',
    'Delete all': '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M9.5 11l5 5M14.5 11l-5 5"/>',
    Delete: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/>',
  };
  const icon = (name, action) => {
    const button = el('button', { type: 'button', className: 'ws-icon', title: name, onclick: action });
    button.setAttribute('aria-label', name);
    button.innerHTML = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`;
    return button;
  };
  let files = [];
  let drawn = '';
  let suppressRefresh = false;
  const closed = new Set();
  const picker = el('input', { type: 'file', multiple: true, hidden: true });
  const status = el('small', { className: 'ws-status' });
  const uploads = el('div', { className: 'ws-uploads', hidden: true, 'aria-live': 'polite' });
  const tree = el('div', { className: 'ws-tree' });
  const sheet = el('dialog', { className: 'ws-sheet' });
  const viewer = el('dialog', { className: 'ws-viewer' });
  const fail = (error) => { status.textContent = error instanceof Error ? error.message : 'Something went wrong.'; };
  const run = (task) => () => Promise.resolve().then(task).catch(fail);

  // Dialogs animate out before they close.
  const shut = (dialog) => new Promise((done) => {
    if (!dialog.open || dialog.classList.contains('is-closing')) return done();
    dialog.classList.add('is-closing');
    window.setTimeout(() => { dialog.classList.remove('is-closing'); dialog.close(); done(); }, 190);
  });
  const animated = (dialog) => {
    dialog.addEventListener('cancel', (event) => { event.preventDefault(); shut(dialog); });
    return dialog;
  };
  animated(sheet);
  animated(viewer);

  // Floating box: with a value it asks for text, without one it confirms.
  const ask = (title, value, ok = 'OK') => new Promise((done) => {
    const input = value === undefined ? null : el('input', { type: 'text', value, spellcheck: false, autocomplete: 'off' });
    let result = null;
    const box = animated(el('dialog', { className: 'ws-popup' }));
    const form = el('form', { onsubmit: (event) => { event.preventDefault(); result = input ? input.value.trim() : true; shut(box); } },
      el('b', { textContent: title }), ...(input ? [input] : []),
      el('div', { className: 'ws-buttons' },
        el('button', { type: 'button', className: 'button', textContent: 'Cancel', onclick: () => shut(box) }),
        el('button', { type: 'submit', className: 'button button-solid', textContent: ok })));
    box.append(form);
    box.onclose = () => { box.remove(); done(result); };
    document.body.append(box);
    box.showModal();
    input?.select();
  });

  function tooLarge(name) {
    const box = animated(el('dialog', { className: 'ws-popup' },
      el('b', { textContent: 'File too large' }),
      el('p', { textContent: `${name} is over the 50 MB limit.` }),
      el('small', { textContent: 'Files stay on this device, so each one must be 50 MB or smaller.' }),
      el('button', { type: 'button', className: 'button button-solid', textContent: 'OK', onclick: () => shut(box) })));
    box.onclose = () => box.remove();
    document.body.append(box);
    box.showModal();
  }

  // Compact upload strip: circular ring, filename, status and live local-write speed.
  const jobs = new Map();
  const speeds = (bytesPerSecond) => {
    if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return '0 B/s';
    if (bytesPerSecond < 1024) return `${Math.round(bytesPerSecond)} B/s`;
    if (bytesPerSecond < 1024 * 1024) return `${(bytesPerSecond / 1024).toFixed(1)} KB/s`;
    return `${(bytesPerSecond / (1024 * 1024)).toFixed(1)} MB/s`;
  };
  const SVG_NS = 'http://www.w3.org/2000/svg';
  function ring() {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'ws-ring');
    svg.setAttribute('viewBox', '0 0 36 36');
    svg.setAttribute('aria-hidden', 'true');
    const bg = document.createElementNS(SVG_NS, 'circle');
    Object.entries({ cx: 18, cy: 18, r: 15, fill: 'none', class: 'ws-ring-bg' }).forEach(([k, v]) => bg.setAttribute(k, v));
    const fg = document.createElementNS(SVG_NS, 'circle');
    Object.entries({ cx: 18, cy: 18, r: 15, fill: 'none', class: 'ws-ring-fg', pathLength: 100 }).forEach(([k, v]) => fg.setAttribute(k, v));
    svg.append(bg, fg);
    return { svg, fg };
  }
  function uploadLabel(job) {
    if (job.status === 'queued') return 'Queued';
    if (job.status === 'done') return 'Saved locally';
    if (job.status === 'error') return job.error || 'Upload failed';
    if (job.phase === 'saving') return 'Saving locally';
    return `Uploading \u00b7 Local write ${speeds(job.speed)}`;
  }
  function paintJob(job) {
    if (!job.row) return;
    job.fg.style.strokeDasharray = `${Math.max(0, Math.min(100, job.percent || 0))} 100`;
    job.statusNode.textContent = uploadLabel(job);
    job.row.dataset.status = job.status;
    job.row.classList.toggle('is-error', job.status === 'error');
    job.row.classList.toggle('is-done', job.status === 'done');
    if (job.nameNode) job.nameNode.textContent = job.name;
    if (job.dismiss) job.dismiss.hidden = job.status !== 'error';
  }
  function removeJob(job) {
    if (!job.row) return;
    const row = job.row;
    job.row = null;
    if (job.timer) window.clearTimeout(job.timer);
    jobs.delete(job.key);
    row.classList.add('is-leaving');
    window.setTimeout(() => {
      row.remove();
      uploads.hidden = jobs.size === 0;
    }, 200);
  }
  function createJob(name, total) {
    const { svg, fg } = ring();
    const nameNode = el('b', { className: 'ws-upload-name', textContent: name });
    const statusNode = el('span', { className: 'ws-upload-status', textContent: 'Queued' });
    const dismiss = el('button', { type: 'button', className: 'ws-upload-x', textContent: '\u00d7', title: 'Dismiss', hidden: true });
    dismiss.setAttribute('aria-label', `Dismiss ${name}`);
    const row = el('div', { className: 'ws-upload' }, svg, el('div', { className: 'ws-upload-text' }, nameNode, statusNode));
    row.dataset.status = 'queued';
    const job = { key: `${Date.now()}_${Math.random().toString(16).slice(2)}`, name, total, loaded: 0, speed: 0, percent: 0, phase: 'reading', status: 'queued', row, fg, nameNode, statusNode, dismiss };
    dismiss.addEventListener('click', () => removeJob(job));
    row.append(dismiss);
    job.row = row;
    jobs.set(job.key, job);
    uploads.append(row);
    uploads.hidden = false;
    return job;
  }
  function updateJob(job, changes) {
    Object.assign(job, changes);
    paintJob(job);
  }

  let queue = Promise.resolve();
  function upload(name, body, type) {
    if (!(body instanceof Blob)) return Promise.reject(new Error('File data is missing.'));
    if (body.size > local().MAX_FILE) {
      tooLarge(name);
      return Promise.resolve(null);
    }
    const job = createJob(name, body.size);
    const task = queue.then(async () => {
      updateJob(job, { status: 'active', phase: 'reading', percent: 0 });
      try {
        const total = body.size;
        if (total > 0 && typeof body.stream === 'function') {
          const reader = body.stream().getReader();
          const samples = [];
          let loaded = 0;
          let lastPaint = 0;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            loaded += value.byteLength;
            const now = performance.now();
            samples.push({ at: now, loaded });
            while (samples.length > 2 && now - samples[0].at > 900) samples.shift();
            const elapsed = (now - samples[0].at) / 1000;
            const speed = elapsed > 0.02 ? (loaded - samples[0].loaded) / elapsed : 0;
            if (now - lastPaint > 70 || loaded >= total) {
              lastPaint = now;
              updateJob(job, { loaded, speed, percent: Math.min(98, Math.round((loaded / total) * 100)) });
            }
          }
          updateJob(job, { loaded: total, percent: 99, phase: 'saving' });
        } else {
          updateJob(job, { phase: 'saving', percent: 50 });
        }
        const stored = body.slice(0, body.size, type || body.type || '');
        const record = await local().saveFile(name, stored, type || body.type || '');
        updateJob(job, { status: 'done', percent: 100, speed: 0, phase: 'done', loaded: record.size });
        const finish = window.setTimeout(() => {
          if (job.status !== 'done') return;
          removeJob(job);
        }, 2400);
        job.timer = finish;
        return { file_id: record.id, name: record.name, size: record.size, type: record.type };
      } catch (error) {
        updateJob(job, { status: 'error', error: error instanceof Error ? error.message : 'Upload failed.' });
        throw error;
      }
    });
    queue = task.catch(() => {});
    return task;
  }

  async function refresh() {
    if (!sheet.open) return;
    const rows = await local().listFiles();
    files = rows.map(({ id, name, type, size }) => ({ id, name, type, size }));
    // Redraw only when something changed, so reopening the sheet stays still.
    const next = JSON.stringify([files.map((f) => [f.id, f.name, f.size]), !!document.querySelector('.chat-user')]);
    if (next === drawn) return;
    drawn = next;
    draw();
  }
  let shown = new Set(); // rows already on screen do not animate again
  const leave = (path) => new Promise((done) => {
    for (const row of tree.children) if (row.dataset.path?.startsWith(path) && (path.endsWith('/') || row.dataset.path === path)) row.classList.add('is-leaving');
    window.setTimeout(done, 180);
  });
  function draw() {
    const before = shown;
    shown = new Set();
    tree.replaceChildren();
    if (!files.length) {
      tree.append(el('p', { className: 'ws-empty', textContent: 'No files yet. Upload to keep files on this device.' }));
      return;
    }
    const root = {};
    for (const file of files) {
      const parts = file.name.split('/');
      let at = root;
      for (const part of parts.slice(0, -1)) at = (at[`${part}/`] ||= {});
      if (parts.at(-1) !== '.keep') at[parts.at(-1)] = file;
      else at['.keep/'] = file;
    }
    const walk = (node, prefix, depth) => {
      const keys = Object.keys(node).filter((k) => k !== '.keep/').sort((a, b) => b.endsWith('/') - a.endsWith('/') || a.localeCompare(b));
      for (const key of keys) {
        const folder = key.endsWith('/') && !node[key].id;
        const path = prefix + key;
        const inside = folder ? files.filter((f) => f.name.startsWith(path)) : [node[key]];
        const label = el('button', {
          type: 'button', className: 'ws-name',
          textContent: folder ? `${closed.has(path) ? '\u25b8' : '\u25be'} ${key.slice(0, -1)}` : key,
          onclick: run(async () => {
            if (!folder) return preview(node[key]);
            if (closed.has(path)) closed.delete(path);
            else {
              closed.add(path);
              for (const row of tree.children) if (row.dataset.path !== path && row.dataset.path?.startsWith(path)) row.classList.add('is-leaving');
              await new Promise((done) => window.setTimeout(done, 180));
            }
            return draw();
          }),
        });
        const tool = (name, task) => {
          const button = icon(name, run(task));
          button.setAttribute('aria-label', `${name} ${key}`);
          return button;
        };
        const row = el('div', { className: before.has(path) ? 'ws-row' : 'ws-row is-new' }, label,
          tool('Rename', () => rename(path, folder, inside)), tool('Delete', () => erase(path, inside)));
        row.dataset.path = path;
        shown.add(path);
        row.style.paddingLeft = `${depth * 16}px`;
        tree.append(row);
        if (folder && !closed.has(path)) walk(node[key], path, depth + 1);
      }
    };
    walk(root, '', 0);
  }

  async function rename(path, folder, inside) {
    const old = path.replace(/\/$/, '');
    const name = (await ask(folder ? 'Rename folder' : 'Rename file', old, 'Rename'))?.replace(/^\/+|\/+$/g, '');
    if (!name || name === old) return;
    const pairs = folder
      ? inside.map((file) => ({ id: file.id, name: `${name}/${file.name.slice(path.length)}` }))
      : [{ id: inside[0].id, name }];
    if (pairs.some((pair) => !local().validPath(pair.name))) throw new Error('Invalid file name.');
    suppressRefresh = true;
    status.textContent = 'Renaming\u2026';
    try {
      await local().renameFiles(pairs);
      status.textContent = '';
    } finally { suppressRefresh = false; }
    await leave(path);
    await refresh();
  }

  async function erase(path, inside) {
    if (!(await ask(`Delete ${path.replace(/\/$/, '')}?`, undefined, 'Delete'))) return;
    suppressRefresh = true;
    status.textContent = 'Deleting\u2026';
    try {
      await leave(path);
      await local().deleteFiles(inside.map((file) => file.id));
      status.textContent = '';
    } finally { suppressRefresh = false; }
    await refresh();
  }

  async function eraseAll() {
    if (!files.length || !(await ask('Delete all files?', undefined, 'Accept'))) return;
    suppressRefresh = true;
    status.textContent = 'Deleting\u2026';
    try {
      for (const row of tree.children) row.classList.add('is-leaving');
      await new Promise((done) => window.setTimeout(done, 180));
      await local().clearFiles();
      status.textContent = '';
    } finally { suppressRefresh = false; }
    await refresh();
  }

  function save(blob, name) {
    const link = el('a', { href: URL.createObjectURL(blob), download: name });
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  }

  // Small highlighter: comments, strings, numbers, keywords and markup tags.
  const WORDS = 'abstract and as async await bool boolean break case catch char class const continue def default del do double elif else enum export extends false final finally float fn for from func function if implements import in interface int is lambda let long match mod new nil none not null or package pass private protected public pub raise return self static str string struct super switch this throw true try type typeof undefined use val var void while with yield None True False';
  function colors(text, ext) {
    const hash = ['py', 'sh', 'bash', 'rb', 'yml', 'yaml', 'toml', 'ini', 'env', 'conf', 'dockerfile', 'mk', 'r'].includes(ext);
    const markup = ['html', 'htm', 'xml', 'svg', 'vue'].includes(ext);
    const code = hash || markup || ['js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'json', 'css', 'scss', 'java', 'kt', 'c', 'h', 'cpp', 'hpp', 'cs', 'go', 'rs', 'php', 'swift', 'dart', 'sql', 'gradle', 'lua'].includes(ext);
    const out = document.createDocumentFragment();
    if (!code || text.length > 100000) { out.append(text); return out; }
    const comment = hash ? '#[^\\n]*' : `<!--[\\s\\S]*?-->|/\\*[\\s\\S]*?\\*/${ext === 'css' ? '' : '|(?<![:\\\\])//[^\\n]*'}${ext === 'sql' || ext === 'lua' ? '|--[^\\n]*' : ''}`;
    const pattern = new RegExp(`(${comment})|("(?:\\\\.|[^"\\\\\\n])*"|'(?:\\\\.|[^'\\\\\\n])*'|\`(?:\\\\.|[^\`\\\\])*\`)|(\\b\\d[\\w.]*\\b)|(${markup ? '</?[A-Za-z][\\w-]*|/?>|' : ''}\\b(?:${WORDS.replaceAll(' ', '|')})\\b)|(\\b[A-Za-z_]\\w*(?=\\())`, 'g');
    let at = 0;
    for (const match of text.matchAll(pattern)) {
      const kind = ['c', 's', 'n', 'k', 'f'][match.slice(1).findIndex((part) => part !== undefined)];
      out.append(text.slice(at, match.index), el('span', { className: `hl-${kind}`, textContent: match[0] }));
      at = match.index + match[0].length;
    }
    out.append(text.slice(at));
    return out;
  }
  // The coloured copy sits exactly under a see-through textarea.
  function codeBox(editor, ext) {
    const shade = el('pre', { ariaHidden: 'true' });
    const paint = () => { shade.replaceChildren(colors(editor.value, ext), '\n'); shade.scrollTop = editor.scrollTop; };
    editor.addEventListener('input', paint);
    editor.addEventListener('scroll', () => { shade.scrollTop = editor.scrollTop; });
    paint();
    return el('div', { className: 'ws-code' }, shade, editor);
  }

  async function preview(file) {
    const name = file.name.split('/').pop();
    const ext = name.split('.').pop().toLowerCase();
    const record = await local().getFile(file.id);
    if (!record) throw new Error('That file is no longer in Files.');
    const blob = record.blob;
    let url = '';
    const media = (tag, mime) => {
      url = URL.createObjectURL(new Blob([blob], { type: mime }));
      return el(tag, { src: url, controls: true });
    };
    const images = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp', avif: 'image/avif' };
    let body;
    let editor = null;
    if (images[ext]) body = media('img', images[ext]);
    else if (['mp4', 'webm', 'mov'].includes(ext)) body = media('video', ext === 'webm' ? 'video/webm' : 'video/mp4');
    else if (['mp3', 'wav', 'ogg', 'm4a'].includes(ext)) body = media('audio', ext === 'mp3' ? 'audio/mpeg' : `audio/${ext === 'm4a' ? 'mp4' : ext}`);
    else if (['pdf', 'docx', 'xlsx', 'pptx'].includes(ext)) {
      body = el('pre', { textContent: await local().extractOnServer(blob, name, 'text') });
    } else if (ext === 'zip') {
      body = el('pre', { textContent: await local().extractOnServer(blob, name, 'zip_list') });
    } else if (blob.size > 2_000_000) body = el('p', { textContent: `${name} is too big to preview. Download it instead.` });
    else {
      const text = await blob.text();
      if (text.includes('\u0000')) body = el('p', { textContent: `${name} \u00b7 ${file.size} bytes. No preview.` });
      else {
        editor = el('textarea', { value: text, spellcheck: false });
        body = codeBox(editor, ext);
      }
    }
    const button = (textContent, onclick) => el('button', { type: 'button', className: 'button', textContent, onclick });
    const bar = el('div', { className: 'ws-bar' }, button('Back', () => shut(viewer)), el('span', { textContent: name }), button('Download', () => save(blob, name)));
    if (editor) {
      bar.append(button('Save', run(async () => {
        const type = local().inferType(file.name, file.type);
        await local().saveFile(file.name, new Blob([editor.value], { type }), type);
        status.textContent = '';
        await shut(viewer);
        await refresh();
      })));
    }
    viewer.replaceChildren(bar, body);
    viewer.onclose = () => url && URL.revokeObjectURL(url);
    viewer.showModal();
  }

  // Minimal ZIP writer using the browser's own deflate.
  const table = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k += 1) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const crc = (bytes) => { let c = 0xffffffff; for (const b of bytes) c = table[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const recordU32 = (size, fields) => {
    const view = new DataView(new ArrayBuffer(size));
    let at = 0;
    for (const [value, width] of fields) {
      if (width === 4) view.setUint32(at, value >>> 0, true);
      else view.setUint16(at, value & 0xffff, true);
      at += width;
    }
    return view.buffer;
  };
  async function writeZip(list, zipName) {
    status.textContent = 'Compressing\u2026';
    const parts = [];
    const directory = [];
    let offset = 0;
    let count = 0;
    for (const file of list) {
      if (file.name.endsWith('/.keep')) continue;
      const found = await local().getFile(file.id);
      if (!found) continue;
      const raw = new Uint8Array(await found.blob.arrayBuffer());
      let packed;
      let method = 8;
      try {
        packed = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
      } catch {
        packed = raw;
        method = 0;
      }
      const name = new TextEncoder().encode(file.name);
      const common = [[20, 2], [0x800, 2], [method, 2], [0, 2], [33, 2], [crc(raw), 4], [packed.length, 4], [raw.length, 4], [name.length, 2], [0, 2]];
      parts.push(recordU32(30, [[0x04034b50, 4], ...common]), name, packed);
      directory.push(recordU32(46, [[0x02014b50, 4], [20, 2], ...common, [0, 2], [0, 2], [0, 2], [0, 4], [offset, 4]]), name);
      offset += 30 + name.length + packed.length;
      count += 1;
    }
    const directorySize = directory.reduce((n, part) => n + part.byteLength, 0);
    const end = recordU32(22, [[0x06054b50, 4], [0, 2], [0, 2], [count, 2], [count, 2], [directorySize, 4], [offset, 4], [0, 2]]);
    save(new Blob([...parts, ...directory, end], { type: 'application/zip' }), zipName);
    status.textContent = '';
  }

  picker.onchange = run(async () => {
    const picked = Array.from(picker.files);
    picker.value = '';
    const tasks = picked.map((file) => upload(file.name, file, file.type).catch((error) => {
      status.textContent = `${file.name}: ${error instanceof Error ? error.message : 'upload failed'}`;
      return null;
    }));
    await Promise.all(tasks);
    await refresh();
  });
  const create = (folder) => run(async () => {
    const name = (await ask(folder ? 'New folder' : 'New file', '', 'Create'))?.replace(/^\/+|\/+$/g, '');
    if (!name) return;
    const target = folder ? `${name}/.keep` : name;
    if (!local().validPath(target)) throw new Error('Invalid file name.');
    if (files.some((file) => file.name === target)) throw new Error(`${target} already exists.`);
    await local().saveFile(target, new Blob([]), folder ? 'application/octet-stream' : local().inferType(target, 'text/plain'));
    await refresh();
  });
  sheet.append(el('div', { className: 'ws-actions' },
    icon('Upload', () => picker.click()), icon('New file', create(false)), icon('New folder', create(true)),
    icon('Download ZIP', run(() => (files.length ? writeZip(files, 'files.zip') : fail(new Error('No files yet.'))))),
    icon('Delete all', run(eraseAll))), uploads, status, tree, picker);
  // A click on the dialog itself (not its contents) is a tap on the backdrop.
  sheet.onclick = (event) => { if (event.target === sheet && event.clientY < sheet.getBoundingClientRect().top) shut(sheet); };
  document.body.append(sheet, viewer);
  byId('ws-open').addEventListener('click', run(async () => {
    status.textContent = '';
    tree.querySelectorAll('.is-new').forEach((row) => row.classList.remove('is-new'));
    if (!sheet.open) sheet.showModal();
    await refresh();
  }));
  window.addEventListener('hope-local-changed', (event) => {
    if (event.detail?.kind !== 'files' || suppressRefresh) return;
    if (sheet.open) refresh().catch(fail);
  });
  window.hopeFiles = { refresh: () => refresh().catch(fail), tooLarge, upload };
})();
