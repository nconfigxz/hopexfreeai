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

  function tooLarge(name) {
    const box = el('dialog', { className: 'ws-popup' },
      el('b', { textContent: 'File too large' }),
      el('p', { textContent: `${name} is over the 50 MB limit.` }),
      el('small', { textContent: 'Upload it to a file host and send the link. Hope will download it.' }),
      el('button', { type: 'button', className: 'button button-solid', textContent: 'OK', onclick: () => box.close() }));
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
    draw();
  }
  function draw() {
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
          onclick: run(() => {
            if (!folder) return preview(node[key]);
            closed.has(path) ? closed.delete(path) : closed.add(path);
            return draw();
          }),
        });
        const menu = el('button', { type: 'button', className: 'ws-icon', textContent: '⋯', onclick: run(() => actions(path, folder, inside)) });
        menu.setAttribute('aria-label', `Actions for ${key}`);
        const row = el('div', { className: 'ws-row' }, label, menu);
        row.style.paddingLeft = `${depth * 16}px`;
        tree.append(row);
        if (folder && !closed.has(path)) walk(node[key], path, depth + 1);
      }
    };
    walk(root, '', 0);
  }
  async function actions(path, folder, inside) {
    const choice = window.prompt(`${path}\nType a new name to rename, "download", or "delete".`, path.replace(/\/$/, ''));
    if (!choice || choice === path.replace(/\/$/, '')) return;
    if (choice === 'delete') await Promise.all(inside.map(remove));
    else if (choice === 'download') {
      if (folder) await zip(inside, `${path.slice(0, -1).split('/').pop()}.zip`);
      else save(await blobOf(inside[0]), path.split('/').pop());
    } else {
      for (const file of inside) {
        const name = folder ? `${choice}/${file.name.slice(path.length)}` : choice;
        const blob = await blobOf(file);
        await upload(name, blob, blob.type);
        await remove(file);
      }
    }
    await refresh();
  }
  function save(blob, name) {
    const link = el('a', { href: URL.createObjectURL(blob), download: name });
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 60000);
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
      else body = editor = el('textarea', { value: text, spellcheck: false });
    }
    const button = (textContent, onclick) => el('button', { type: 'button', className: 'button', textContent, onclick });
    const bar = el('div', { className: 'ws-bar' }, button('Back', () => viewer.close()), el('span', { textContent: name }), button('Download', () => save(blob, name)));
    if (editor) {
      bar.append(button('Save', run(async () => {
        await upload(file.name, new Blob([editor.value]), 'text/plain');
        await remove(file);
        viewer.close();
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
    const name = window.prompt(folder ? 'Folder name' : 'File name')?.trim().replace(/^\/+|\/+$/g, '');
    if (!name) return;
    await upload(folder ? `${name}/.keep` : name, new Blob([]), 'text/plain');
    await refresh();
  });
  sheet.append(el('div', { className: 'ws-actions' },
    icon('Upload', () => picker.click()), icon('New file', create(false)), icon('New folder', create(true)),
    icon('Download ZIP', run(() => (files.length ? zip(files, 'workspace.zip') : fail(new Error('No files yet.')))))), status, tree, picker);
  // A click on the dialog itself (not its contents) is a tap on the backdrop.
  sheet.onclick = (event) => { if (event.target === sheet && event.clientY < sheet.getBoundingClientRect().top) sheet.close(); };
  document.body.append(sheet, viewer);
  byId('ws-open').addEventListener('click', run(async () => { status.textContent = ''; sheet.showModal(); await refresh(); }));
  window.hopeFiles = { refresh: () => refresh().catch(fail), tooLarge, upload };
})();
