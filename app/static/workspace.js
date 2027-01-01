// Files sheet: tree, actions, previews and ZIP download for the temporary workspace.
(() => {
  const byId = (id) => document.getElementById(id);
  const api = async (url, options = {}) => {
    const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', ...options, headers: { ...window.hopeWorkspace.headers(), ...options.headers } });
    if (!response.ok) throw new Error((await response.json().catch(() => ({})))?.error?.message || `Request failed (HTTP ${response.status}).`);
    return response;
  };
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
  const closed = new Set();
  const picker = el('input', { type: 'file', multiple: true, hidden: true });
  const status = el('small', { className: 'ws-status' });
  const tree = el('div', { className: 'ws-tree' });
  const sheet = el('dialog', { className: 'ws-sheet' });
  const viewer = el('dialog', { className: 'ws-viewer' });
  const fail = (error) => { status.textContent = error.message; };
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
      el('small', { textContent: 'Upload it to a file host and send the link. Hope will download it.' }),
      el('button', { type: 'button', className: 'button button-solid', textContent: 'OK', onclick: () => shut(box) })));
    box.onclose = () => box.remove();
    document.body.append(box);
    box.showModal();
  }
  async function upload(name, body, type) {
    if (body.size > 50000000) { tooLarge(name); return null; }
    const size = 4000000;
    const count = Math.max(1, Math.ceil(body.size / size));
    const id = count > 1 ? Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('') : '';
    let response;
    for (let part = 0; part < count; part += 1) {
      const headers = { 'Content-Type': type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(name) };
      if (id) Object.assign(headers, { 'X-Upload-Id': id, 'X-Part': String(part), 'X-Parts': String(count) });
      response = await api('/api/files', { method: 'POST', body: body.slice(part * size, (part + 1) * size), headers });
    }
    return response.json();
  }
  const blobOf = async (file) => (await api(`/api/files/${encodeURIComponent(file.file_id)}`)).blob();
  const remove = (file) => api(`/api/files/${encodeURIComponent(file.file_id)}`, { method: 'DELETE' });

  async function refresh() {
    if (!sheet.open) return;
    files = (await (await api('/api/files')).json()).files;
    // Redraw only when something changed, so reopening the sheet stays still.
    const next = JSON.stringify([files.map((f) => [f.file_id, f.name]), !!document.querySelector('.chat-user')]);
    if (next === drawn) return;
    drawn = next;
    draw();
  }
  let drawn = '';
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
      tree.append(el('p', { className: 'ws-empty', textContent: document.querySelector('.chat-user') ? 'No files yet.' : 'Send a message to start the workspace.' }));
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
        const folder = key.endsWith('/') && !node[key].file_id;
        const path = prefix + key;
        const inside = folder ? files.filter((f) => f.name.startsWith(path)) : [node[key]];
        const label = el('button', {
          type: 'button', className: 'ws-name',
          textContent: folder ? `${closed.has(path) ? '▸' : '▾'} ${key.slice(0, -1)}` : key,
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
    if (files.some((f) => f.name === name || f.name.startsWith(`${name}/`))) throw new Error(`${name} already exists.`);
    status.textContent = 'Renaming\u2026';
    for (const file of inside) {
      const blob = await blobOf(file);
      await upload(folder ? `${name}/${file.name.slice(path.length)}` : name, blob, blob.type);
      await remove(file);
    }
    status.textContent = '';
    await refresh();
  }
  async function erase(path, inside) {
    if (!(await ask(`Delete ${path.replace(/\/$/, '')}?`, undefined, 'Delete'))) return;
    await Promise.all(inside.map(remove));
    await leave(path);
    await refresh();
  }
  async function eraseAll() {
    if (!files.length || !(await ask('Delete all files?', undefined, 'Accept'))) return;
    status.textContent = 'Deleting\u2026';
    for (const row of tree.children) row.classList.add('is-leaving');
    await api('/api/files', { method: 'DELETE' });
    status.textContent = '';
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
    const blob = await blobOf(file);
    let url = '';
    const media = (tag, mime) => {
      url = URL.createObjectURL(new Blob([blob], { type: mime }));
      return el(tag, { src: url, controls: true });
    };
    const images = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp' };
    let body;
    let editor = null;
    if (images[ext]) body = media('img', images[ext]);
    else if (['mp4', 'webm', 'mov'].includes(ext)) body = media('video', ext === 'webm' ? 'video/webm' : 'video/mp4');
    else if (['mp3', 'wav', 'ogg', 'm4a'].includes(ext)) body = media('audio', ext === 'mp3' ? 'audio/mpeg' : `audio/${ext === 'm4a' ? 'mp4' : ext}`);
    else if (['pdf', 'docx', 'xlsx', 'pptx', 'zip'].includes(ext)) {
      body = el('pre', { textContent: (await (await api(`/api/files/${encodeURIComponent(file.file_id)}?text=1`)).json()).text });
    } else if (file.size > 1000000) body = el('p', { textContent: `${name} is too big to preview. Download it instead.` });
    else {
      const text = await blob.text();
      if (text.includes('\u0000')) body = el('p', { textContent: `${name} · ${file.size} bytes. No preview.` });
      else {
        editor = el('textarea', { value: text, spellcheck: false });
        body = codeBox(editor, ext);
      }
    }
    const button = (textContent, onclick) => el('button', { type: 'button', className: 'button', textContent, onclick });
    const bar = el('div', { className: 'ws-bar' }, button('Back', () => shut(viewer)), el('span', { textContent: name }), button('Download', () => save(blob, name)));
    if (editor) {
      bar.append(button('Save', run(async () => {
        await upload(file.name, new Blob([editor.value]), 'text/plain');
        await remove(file);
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
  const record = (size, fields) => {
    const view = new DataView(new ArrayBuffer(size));
    let at = 0;
    for (const [value, width] of fields) { width === 2 ? view.setUint16(at, value, true) : view.setUint32(at, value, true); at += width; }
    return view.buffer;
  };
  async function zip(list, zipName) {
    status.textContent = 'Compressing…';
    const parts = [];
    const directory = [];
    let offset = 0;
    for (const file of list) {
      const raw = new Uint8Array(await (await blobOf(file)).arrayBuffer());
      const packed = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
      const name = new TextEncoder().encode(file.name);
      const common = [[20, 2], [0x800, 2], [8, 2], [0, 2], [33, 2], [crc(raw), 4], [packed.length, 4], [raw.length, 4], [name.length, 2], [0, 2]];
      parts.push(record(30, [[0x04034b50, 4], ...common]), name, packed);
      directory.push(record(46, [[0x02014b50, 4], [20, 2], ...common, [0, 2], [0, 2], [0, 2], [0, 4], [offset, 4]]), name);
      offset += 30 + name.length + packed.length;
    }
    const size = directory.reduce((n, p) => n + p.byteLength, 0);
    const end = record(22, [[0x06054b50, 4], [0, 2], [0, 2], [list.length, 2], [list.length, 2], [size, 4], [offset, 4], [0, 2]]);
    save(new Blob([...parts, ...directory, end], { type: 'application/zip' }), zipName);
    status.textContent = '';
  }

  picker.onchange = run(async () => {
    for (const file of Array.from(picker.files)) await upload(file.name, file, file.type);
    picker.value = '';
    await refresh();
  });
  const create = (folder) => run(async () => {
    const name = (await ask(folder ? 'New folder' : 'New file', '', 'Create'))?.replace(/^\/+|\/+$/g, '');
    if (!name) return;
    await upload(folder ? `${name}/.keep` : name, new Blob([]), 'text/plain');
    await refresh();
  });
  sheet.append(el('div', { className: 'ws-actions' },
    icon('Upload', () => picker.click()), icon('New file', create(false)), icon('New folder', create(true)),
    icon('Download ZIP', run(() => (files.length ? zip(files, 'workspace.zip') : fail(new Error('No files yet.'))))),
    icon('Delete all', run(eraseAll))), status, tree, picker);
  // A click on the dialog itself (not its contents) is a tap on the backdrop.
  sheet.onclick = (event) => { if (event.target === sheet && event.clientY < sheet.getBoundingClientRect().top) shut(sheet); };
  document.body.append(sheet, viewer);
  byId('ws-open').addEventListener('click', run(async () => { status.textContent = ''; tree.querySelectorAll('.is-new').forEach((row) => row.classList.remove('is-new')); sheet.showModal(); await refresh(); }));
  window.hopeFiles = { refresh: () => refresh().catch(fail), tooLarge, upload };
})();
