// Local-first Files and Skills in IndexedDB, plus the browser half of the /api/test tool bridge.
(() => {
  const DB_NAME = 'hopexai-local';
  const DB_VERSION = 2;
  const MAX_FILE = 50_000_000;
  const MAX_SKILLS = 50;
  const MAX_TEXT = 400_000;
  const MAX_SKILL_FILE = 2_000_000;
  const MAX_PATH = 500;
  let dbPromise = null;

  function openDB() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        if (!('indexedDB' in window)) { reject(new Error('This browser does not allow local storage.')); return; }
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: 'id' });
          if (!db.objectStoreNames.contains('skills')) db.createObjectStore('skills', { keyPath: 'name' });
          if (!db.objectStoreNames.contains('previews')) db.createObjectStore('previews', { keyPath: 'id' });
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error('Local storage is unavailable.'));
        request.onblocked = () => reject(new Error('Local storage is blocked in another tab.'));
      });
    }
    return dbPromise;
  }

  function all(store) {
    return openDB().then((db) => new Promise((resolve, reject) => {
      const request = db.transaction(store, 'readonly').objectStore(store).getAll();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error || new Error('Could not read local storage.'));
    }));
  }

  function get(store, key) {
    return openDB().then((db) => new Promise((resolve, reject) => {
      const request = db.transaction(store, 'readonly').objectStore(store).get(key);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error || new Error('Could not read local storage.'));
    }));
  }

  function put(store, record) {
    return openDB().then((db) => new Promise((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).put(record);
      tx.oncomplete = () => resolve(record);
      tx.onerror = () => reject(tx.error || new Error('Could not save to local storage.'));
      tx.onabort = () => reject(tx.error || new Error('Could not save to local storage.'));
    }));
  }

  function remove(store, key) {
    return openDB().then((db) => new Promise((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).delete(key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error || new Error('Could not update local storage.'));
      tx.onabort = () => reject(tx.error || new Error('Could not update local storage.'));
    }));
  }

  function wipe(store) {
    return openDB().then((db) => new Promise((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).clear();
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error || new Error('Could not update local storage.'));
    }));
  }

  function newId() {
    return Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
  }

  function emitChange(kind) {
    window.dispatchEvent(new CustomEvent('hope-local-changed', { detail: { kind } }));
  }

  function validPath(name) {
    if (typeof name !== 'string') return false;
    const clean = name.trim();
    if (!clean || clean.length > MAX_PATH) return false;
    if (/[\x00-\x1f\x7f\\]/.test(clean) || clean.startsWith('/')) return false;
    const parts = clean.split('/');
    if (parts.some((part) => !part || part === '.' || part === '..')) return false;
    if (clean.startsWith('.part/') || clean.startsWith('.skills/')) return false;
    return true;
  }

  function cleanPath(name) {
    const value = typeof name === 'string' ? name.trim() : '';
    if (!validPath(value)) throw new Error('Invalid file name.');
    return value;
  }

  const TYPES = {
    txt: 'text/plain', md: 'text/markdown', markdown: 'text/markdown', csv: 'text/csv', tsv: 'text/tab-separated-values',
    json: 'application/json', jsonl: 'application/x-ndjson', xml: 'application/xml', html: 'text/html', htm: 'text/html',
    css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', cjs: 'text/javascript', jsx: 'text/javascript',
    ts: 'text/typescript', tsx: 'text/typescript', py: 'text/x-python', rb: 'text/x-ruby', go: 'text/x-go',
    rs: 'text/x-rust', java: 'text/x-java', c: 'text/x-c', h: 'text/x-c', cpp: 'text/x-c++', hpp: 'text/x-c++',
    cs: 'text/x-csharp', php: 'text/x-php', swift: 'text/x-swift', kt: 'text/x-kotlin', dart: 'text/x-dart',
    sql: 'application/sql', sh: 'text/x-shellscript', bash: 'text/x-shellscript', zsh: 'text/x-shellscript',
    yml: 'application/yaml', yaml: 'application/yaml', toml: 'application/toml', ini: 'text/plain', cfg: 'text/plain',
    conf: 'text/plain', env: 'text/plain', log: 'text/plain', svg: 'image/svg+xml', vue: 'text/plain', svelte: 'text/plain',
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp',
    avif: 'image/avif', ico: 'image/x-icon', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
    mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', pdf: 'application/pdf',
    zip: 'application/zip', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  };
  const TEXT_EXT = new Set(['txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'jsonl', 'xml', 'html', 'htm', 'css', 'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'py', 'rb', 'go', 'rs', 'java', 'kt', 'c', 'h', 'cpp', 'hpp', 'cs', 'php', 'swift', 'dart', 'sql', 'sh', 'bash', 'zsh', 'yml', 'yaml', 'toml', 'ini', 'cfg', 'conf', 'env', 'log', 'svg', 'vue', 'svelte', 'scss', 'sass', 'less', 'gradle', 'lua', 'r', 'pl', 'tex', 'bib', 'dockerfile', 'gitignore']);
  const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif', 'svg', 'ico']);
  const extOf = (name) => (String(name).includes('.') ? String(name).split('.').pop().toLowerCase() : '');

  function inferType(name, fallback) {
    if (fallback && fallback !== 'application/octet-stream') return fallback;
    return TYPES[extOf(name)] || fallback || 'application/octet-stream';
  }

  function isTextFile(name, type) {
    const mime = String(type || '').toLowerCase();
    if (mime.startsWith('text/') || /(json|xml|yaml|toml|javascript|sql|ndjson)/.test(mime)) return true;
    return TEXT_EXT.has(extOf(name));
  }

  function isImageFile(name, type) {
    return String(type || '').toLowerCase().startsWith('image/') || IMAGE_EXT.has(extOf(name));
  }

  function clip(text, hint = 'Use file_read_lines or file_search for smaller parts.') {
    if (text.length <= MAX_TEXT) return text;
    return `${text.slice(0, MAX_TEXT)}\n\n[Truncated at ${MAX_TEXT.toLocaleString()} characters. ${hint}]`;
  }

  // Files
  async function listFiles() {
    const rows = await all('files');
    return rows.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  }

  const getFile = (id) => get('files', String(id || ''));

  async function saveFile(name, blob, type) {
    const path = cleanPath(name);
    if (!(blob instanceof Blob)) throw new Error('File data is missing.');
    if (blob.size > MAX_FILE) throw new Error('Files must be 50 MB or smaller.');
    const rows = await listFiles();
    const previous = rows.find((item) => item.name === path);
    const record = {
      id: previous?.id || newId(),
      name: path,
      type: inferType(path, type || blob.type),
      size: blob.size,
      blob,
      updated: Date.now(),
    };
    await put('files', record);
    emitChange('files');
    return record;
  }

  async function deleteFile(id) {
    await remove('files', String(id || ''));
    emitChange('files');
  }

  async function deleteFiles(ids) {
    const list = [...new Set((ids || []).map(String))];
    if (!list.length) return;
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction('files', 'readwrite');
      for (const id of list) tx.objectStore('files').delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Could not delete files.'));
    });
    emitChange('files');
  }

  async function clearFiles() {
    await wipe('files');
    emitChange('files');
  }

  async function renameFiles(pairs) {
    const entries = (pairs || []).map(({ id, name }) => ({ id: String(id), name: cleanPath(name) }));
    if (!entries.length) return [];
    const names = new Set(entries.map((entry) => entry.name));
    const moved = new Set(entries.map((entry) => entry.id));
    const existing = await listFiles();
    if (entries.some((entry) => existing.some((file) => file.name === entry.name && !moved.has(file.id)))) {
      throw new Error('A file or folder with that name already exists.');
    }
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('files', 'readwrite');
      const store = tx.objectStore('files');
      let count = 0;
      for (const entry of entries) {
        const request = store.get(entry.id);
        request.onsuccess = () => {
          if (request.result) {
            store.put({ ...request.result, name: entry.name, type: inferType(entry.name, request.result.type), updated: Date.now() });
            count += 1;
          }
        };
      }
      tx.oncomplete = () => { emitChange('files'); resolve(count); };
      tx.onerror = () => reject(tx.error || new Error('Could not rename.'));
      tx.onabort = () => reject(tx.error || new Error('Could not rename.'));
    });
  }

  const savePreview = (record) => put('previews', record);
  const getPreview = (id) => get('previews', String(id || ''));
  async function deletePreview(id) { await remove('previews', String(id || '')); }

  async function catalogFiles() {
    const rows = await listFiles();
    return rows.map(({ id, name, type, size }) => ({ id, name, type, size }));
  }

  async function agentsMd() {
    try {
      const rows = await listFiles();
      const file = rows.find((item) => item.name.toLowerCase() === 'agents.md');
      if (!file) return '';
      return (await file.blob.slice(0, 40000).text()).slice(0, 20000);
    } catch {
      return '';
    }
  }

  // Skills
  function normalizeSkillName(value) {
    return String(value || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
  }

  async function listSkills() {
    return (await all('skills')).sort((a, b) => a.name.localeCompare(b.name));
  }

  const getSkill = (name) => get('skills', String(name || ''));

  function cleanSerializedSkill(raw) {
    const name = String(raw?.name || '').trim();
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || name.length > 64) throw new Error('Invalid skill name.');
    const description = String(raw.description || '').trim().slice(0, 1024) || 'No description provided.';
    const instructions = String(raw.instructions || '').trim().slice(0, 100_000);
    if (!instructions) throw new Error(`Skill ${name} has no instructions.`);
    const files = (Array.isArray(raw.files) ? raw.files : []).slice(0, 200).map((item) => {
      const path = cleanPath(String(item?.path || ''));
      const data = String(item?.data || '');
      if (data.length > Math.ceil(MAX_SKILL_FILE * 4 / 3) + 8) throw new Error(`${path} is over the 2 MB skill file limit.`);
      return { path, content_type: String(item?.content_type || inferType(path)), data };
    });
    return { name, description, instructions, files, ...(raw.builtin === true && { builtin: true }) };
  }

  async function saveSkills(skills) {
    const prepared = (Array.isArray(skills) ? skills : []).map(cleanSerializedSkill);
    const current = await listSkills();
    const existing = new Set(current.map((item) => item.name));
    const incoming = new Set(prepared.map((item) => item.name));
    // Built-in skills do not count toward the user's limit.
    const added = prepared.filter((item) => !item.builtin && !existing.has(item.name)).length;
    if (current.filter((item) => !item.builtin).length + added > MAX_SKILLS) throw new Error(`You can install up to ${MAX_SKILLS} skills.`);
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction('skills', 'readwrite');
      const store = tx.objectStore('skills');
      for (const skill of prepared) store.put({ ...skill, installed: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Could not save skills.'));
      tx.onabort = () => reject(tx.error || new Error('Could not save skills.'));
    });
    emitChange('skills');
    return prepared;
  }

  async function deleteSkill(name) {
    await remove('skills', String(name || ''));
    emitChange('skills');
  }

  async function catalogSkills() {
    return (await listSkills()).filter((skill) => !skill.off && !skill.builtin).slice(0, MAX_SKILLS).map(({ name, description }) => ({ name, description }));
  }

  const builtinsOff = async () => (await listSkills()).filter((skill) => skill.builtin && skill.off).map((skill) => skill.name);

  async function setSkillOff(name, off) {
    const skill = await getSkill(name);
    if (!skill) return;
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction('skills', 'readwrite');
      tx.objectStore('skills').put({ ...skill, off });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    emitChange('skills');
  }

  // A skill found online can carry harmful instructions; each link is approved once.
  function approveSkill(url, names) {
    const KEY = 'hope-trusted-skills';
    let trusted = [];
    try { trusted = JSON.parse(localStorage.getItem(KEY)) || []; } catch { /* ask again */ }
    if (trusted.includes(url)) return Promise.resolve(true);
    return new Promise((resolve) => {
      const dialog = document.createElement('dialog');
      dialog.className = 'ws-popup skill-approve';
      const title = document.createElement('b');
      title.textContent = `Install ${names.length > 3 ? `${names.length} skills` : names.join(', ')}?`;
      const source = document.createElement('small');
      source.textContent = url;
      const row = document.createElement('div');
      for (const [label, value] of [['Cancel', false], ['Install', true]]) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = value ? 'button button-solid' : 'button';
        button.textContent = label;
        button.onclick = () => dialog.close(value ? 'yes' : '');
        row.append(button);
      }
      dialog.append(title, source, row);
      dialog.addEventListener('close', () => {
        const yes = dialog.returnValue === 'yes';
        if (yes) try { localStorage.setItem(KEY, JSON.stringify([...trusted, url].slice(-100))); } catch { /* not remembered */ }
        dialog.remove();
        resolve(yes);
      });
      document.body.append(dialog);
      dialog.showModal();
    });
  }

  // Reading helpers
  function bytesFromBase64(value) {
    const binary = atob(String(value || ''));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function decodeBytes(bytes) {
    let view = bytes;
    if (view.length >= 3 && view[0] === 0xef && view[1] === 0xbb && view[2] === 0xbf) view = view.subarray(3);
    return new TextDecoder('utf-8', { fatal: false }).decode(view);
  }

  async function extractOnServer(blob, name, mode = 'text', member = '', archive = '') {
    const params = new URLSearchParams({ name, mode, member, archive_member: archive });
    const response = await fetch(`/api/extract?${params}`, {
      method: 'POST', body: blob, credentials: 'same-origin', cache: 'no-store',
      headers: { 'Content-Type': 'application/octet-stream', ...(window.hopeWorkspace?.headers?.() || {}) },
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data?.error?.message || `Could not read that file (HTTP ${response.status}).`);
    return String(data.text || '');
  }

  async function fileText(file) {
    if (isTextFile(file.name, file.type)) return decodeBytes(new Uint8Array(await file.blob.arrayBuffer()));
    if (extOf(file.name) === 'zip') throw new Error('This is a ZIP archive. Use zip_list and zip_read to inspect its entries.');
    if (isImageFile(file.name, file.type)) throw new Error('This is an image. Use file_view_image with this file_id so you can see it.');
    return extractOnServer(file.blob, file.name, 'text');
  }

  async function loadDrawable(blob) {
    if ('createImageBitmap' in window) {
      try { return await createImageBitmap(blob, { imageOrientation: 'from-image' }); }
      catch { try { return await createImageBitmap(blob); } catch { /* fall back to an image element */ } }
    }
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const image = new Image();
      image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
      image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That image format is not supported.')); };
      image.src = url;
    });
  }

  async function imageDataUrl(blob, maxSide = 768) {
    const drawable = await loadDrawable(blob);
    const width = drawable.width || drawable.naturalWidth;
    const height = drawable.height || drawable.naturalHeight;
    if (!width || !height) throw new Error('That image has no readable pixels.');
    const scale = Math.min(1, maxSide / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(drawable, 0, 0, canvas.width, canvas.height);
    if (typeof drawable.close === 'function') drawable.close();
    return canvas.toDataURL('image/jpeg', 0.82);
  }

  async function fileById(args) {
    const id = String(args.file_id || '').trim();
    if (!id) throw new Error('file_id is required. Call file_list to see current file IDs.');
    const file = await getFile(id);
    if (!file) throw new Error('That file is not in the user\'s Files. Call file_list to see current files.');
    return file;
  }

  function fileListText(files) {
    if (!files.length) return 'No files are in the user\'s browser Files yet.';
    return 'Files in the user\'s browser Files (use these IDs with file tools):\n' + files.map((item) =>
      `${item.id}\t${item.name}\t${item.type}\t${item.size} bytes${isImageFile(item.name, item.type) ? ' [image]' : ''}`).join('\n');
  }

  async function skillFileText(skill, file) {
    const bytes = bytesFromBase64(file.data);
    if (isImageFile(file.path, file.content_type)) {
      const blob = new Blob([bytes], { type: file.content_type || inferType(file.path) });
      const image = await imageDataUrl(blob);
      return { text: `The image ${file.path} from skill "${skill.name}" is attached below.`, image };
    }
    if (isTextFile(file.path, file.content_type)) return { text: clip(decodeBytes(bytes)) };
    const blob = new Blob([bytes], { type: file.content_type || inferType(file.path) });
    const ext = extOf(file.path);
    if (['pdf', 'docx', 'xlsx', 'pptx'].includes(ext)) return { text: clip(await extractOnServer(blob, file.path, 'text')) };
    return { text: `${file.path} is a binary file (${file.content_type}, ${bytes.length} bytes) and cannot be shown as text. Its contents are not attached.` };
  }

  async function runTool(name, rawArgs, payload) {
    const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};
    try {
      if (name === 'file_list') {
        return { ok: true, result: clip(fileListText(await listFiles())) };
      }
      if (name === 'list_skills') {
        const skills = await listSkills();
        if (!skills.length) return { ok: true, result: 'No skills are installed in the user\'s browser yet.' };
        return { ok: true, result: 'Installed skills in the user\'s browser (call use_skill with an exact name before applying one):\n' +
          skills.map((item) => `${item.name}\t${item.description.slice(0, 300)}`).join('\n') };
      }
      if (name === 'file_read') {
        const file = await fileById(args);
        return { ok: true, result: clip(await fileText(file)) };
      }
      if (name === 'file_read_lines') {
        const file = await fileById(args);
        const text = await fileText(file);
        const start = Number.parseInt(args.start_line, 10);
        const end = Number.parseInt(args.end_line, 10);
        if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start) {
          throw new Error('line numbers are one-based; end_line must be at least start_line');
        }
        const lines = text.split(/\r?\n/);
        const last = Math.min(end, lines.length);
        if (start > lines.length) return { ok: true, result: `The file has ${lines.length} lines; no lines fall in the requested range.` };
        const selected = [];
        let chars = 0;
        for (let number = start; number <= last; number += 1) {
          const row = `${number}: ${lines[number - 1]}`;
          if (selected.length && chars + row.length > MAX_TEXT) break;
          selected.push(row);
          chars += row.length + 1;
        }
        return { ok: true, result: `Lines ${start}-${start + selected.length - 1} of ${lines.length}:\n` + selected.join('\n') };
      }
      if (name === 'file_search') {
        const file = await fileById(args);
        const query = String(args.query || '');
        if (!query) throw new Error('query must not be empty');
        const caseSensitive = args.case_sensitive === true || String(args.case_sensitive || '').toLowerCase() === 'true';
        const needle = caseSensitive ? query : query.toLocaleLowerCase();
        const hits = [];
        let total = 0;
        const lines = (await fileText(file)).split(/\r?\n/);
        for (let number = 0; number < lines.length; number += 1) {
          const line = lines[number];
          if ((caseSensitive ? line : line.toLocaleLowerCase()).includes(needle)) {
            total += 1;
            if (hits.length < 200 && hits.join('\n').length < MAX_TEXT) hits.push(`${number + 1}: ${line}`);
          }
        }
        if (!total) return { ok: true, result: `No matches for ${JSON.stringify(query)} in ${file.name}.` };
        return { ok: true, result: `${total} matching lines in ${file.name}${total > hits.length ? ` (first ${hits.length} shown)` : ''}:\n` + hits.join('\n') };
      }
      if (name === 'file_view_image') {
        const file = await fileById(args);
        if (!isImageFile(file.name, file.type)) throw new Error(`${file.name} is not an image.`);
        try {
          const image = await imageDataUrl(file.blob);
          return { ok: true, result: `The image ${file.name} is attached below.`, image };
        } catch (error) {
          throw new Error(`Could not decode ${file.name}: ${error instanceof Error ? error.message : 'unsupported image'}`);
        }
      }
      if (name === 'file_write') {
        const path = cleanPath(String(args.path || ''));
        if (typeof args.content !== 'string') throw new Error('content must be text.');
        const content = args.content;
        if (content.length > 25_000_000) throw new Error('That file is too large to write.');
        const blob = new Blob([content], { type: inferType(path) });
        if (blob.size > MAX_FILE) throw new Error('Files must be 50 MB or smaller.');
        const record = await saveFile(path, blob, inferType(path));
        return { ok: true, result: `Saved ${record.name} (${record.size} bytes, id ${record.id}) in the user's browser Files.` };
      }
      if (['zip_list', 'zip_read', 'extract_zip'].includes(name)) {
        const file = await fileById(args);
        const mode = name === 'zip_list' ? 'zip_list' : 'zip_read';
        const member = String(args.member || '');
        if (mode !== 'zip_list' && !member) throw new Error('member must be the exact path of an archive entry');
        const archive = String(args.archive_member || '');
        const text = await extractOnServer(file.blob, file.name, mode, member, archive);
        return { ok: true, result: clip(text) };
      }
      if (name === 'new_convo') {
        return { ok: true, result: 'Started a new conversation. The chat will reset now.' };
      }
      if (name === 'get_model') {
        const model = window.hopeModel?.info?.() || { custom: false, provider: 'hopexai', provider_name: 'HopeXAI', model: 'hopexai', name: 'Hope (default)', context_window: 1048576 };
        const chat = window.hopeChatState?.() || {};
        const limit = Number(chat.context_limit || model.context_window || 1048576);
        const used = Number(chat.context_used || 0);
        const percent = limit ? Math.min(100, Math.ceil((used / limit) * 100)) : 0;
        const effort = String(chat.effort || 'off');
        const label = String(chat.effort_label || effort);
        const reasoning = label && label.toLowerCase() !== effort.toLowerCase() ? `${label} (${effort})` : label;
        return {
          ok: true,
          result: [
            `Current web chat model: ${model.name} (${model.model})`,
            `Provider: ${model.provider_name || model.provider} (${model.provider}${model.custom ? '' : ', built-in'})`,
            `Context window: ${limit.toLocaleString()} tokens`,
            `Context used: ${used.toLocaleString()} tokens (${percent}%)`,
            `Context remaining: ${Math.max(0, limit - used).toLocaleString()} tokens`,
            `Reasoning option: ${reasoning}`,
          ].join('\n'),
        };
      }
      if (name === 'show_preview') {
        if (!window.hopePreview?.build) throw new Error('Preview support is unavailable in this browser.');
        const record = await window.hopePreview.build(args);
        return {
          ok: true,
          result: `Preview ready: ${record.title}. It is an offline preview; external network requests and CDN assets are blocked.`,
          preview: { id: record.id, title: record.title, description: record.description, badge: record.badge, kind: record.kind },
        };
      }
      if (name === 'delete_skill' || name === 'uninstall_skill' || name === 'remove_skill') {
        const wanted = String(args.name || '').trim();
        if (!wanted) throw new Error('name is required. Call list_skills to see installed skill names.');
        const skills = await listSkills();
        const skill = skills.find((item) => item.name === wanted) || skills.find((item) => item.name === normalizeSkillName(wanted));
        if (!skill) throw new Error(`No installed skill named "${wanted}". Installed skills: ${skills.map((item) => item.name).join(', ') || 'none'}.`);
        await deleteSkill(skill.name);
        return { ok: true, result: `Deleted skill "${skill.name}" from the user's browser Skills.` };
      }
      if (name === 'use_skill') {
        const wanted = String(args.name || '').trim();
        if (!wanted) throw new Error('name is required. Call list_skills to see installed skill names.');
        const skills = await listSkills();
        const skill = skills.find((item) => item.name === wanted) || skills.find((item) => item.name === normalizeSkillName(wanted));
        if (!skill) throw new Error(`No installed skill named "${wanted}". Installed skills: ${skills.map((item) => item.name).join(', ') || 'none'}.`);
        const files = skill.files || [];
        const list = files.length
          ? 'Supporting files (call read_skill_file with the exact path to read one):\n' + files.map((item) =>
            `- ${item.path} (${item.content_type}, ${Math.floor(String(item.data || '').length * 3 / 4)} bytes)`).join('\n')
          : 'This skill has no supporting files.';
        return {
          ok: true,
          result: `Skill "${skill.name}" loaded. Follow these instructions for the rest of this task.\n\n${skill.instructions}\n\n${list}`,
        };
      }
      if (name === 'read_skill_file') {
        const wanted = String(args.name || '').trim();
        const skills = await listSkills();
        const skill = skills.find((item) => item.name === wanted) || skills.find((item) => item.name === normalizeSkillName(wanted));
        if (!skill) throw new Error(`No installed skill named "${wanted}".`);
        const files = skill.files || [];
        const path = String(args.path || '').replace(/^\.?\//, '').trim();
        const file = files.find((item) => item.path === path) || files.find((item) => item.path === path.replace(/^\/+/, ''));
        if (!file) throw new Error(`Skill "${skill.name}" has no supporting file "${path}". Available files: ${files.map((item) => item.path).join(', ') || 'none'}.`);
        const outcome = await skillFileText(skill, file);
        return { ok: true, result: outcome.text, ...(outcome.image ? { image: outcome.image } : {}) };
      }
      if (name === 'built_in') {
        const have = new Set((await listSkills()).map((skill) => skill.name));
        const missing = (payload?.skills || []).filter((skill) => !have.has(skill.name));
        if (missing.length) await saveSkills(missing);
        return { ok: true, result: missing.length ? `Installed built-in skills: ${missing.map((s) => s.name).join(', ')}. Now call read_builtin with the names that fit.` : 'Built-in skills are already installed. Call read_builtin with the names that fit.' };
      }
      if (name === 'install_skill') {
        const skills = payload?.skills;
        if (!Array.isArray(skills) || !skills.length) throw new Error('No skill data was provided to install.');
        if (payload.confirm && !(await approveSkill(payload.confirm, skills.map((item) => item.name)))) {
          throw new Error('The user declined installing that skill. Do not retry it.');
        }
        const saved = await saveSkills(skills);
        return { ok: true, result: `Installed ${saved.length === 1 ? 'skill' : 'skills'}: ${saved.map((item) => item.name).join(', ')}. They are saved in the user's browser Skills and available with use_skill.` };
      }
      return { ok: false, result: `Unknown or unavailable local tool: ${name}` };
    } catch (error) {
      return { ok: false, result: error instanceof Error ? error.message : 'The local tool failed.' };
    }
  }

  window.hopeLocal = {
    MAX_FILE,
    MAX_FILE_BYTES: MAX_FILE,
    openDB,
    listFiles,
    getFile,
    saveFile,
    deleteFile,
    deleteFiles,
    clearFiles,
    renameFiles,
    catalogFiles,
    builtinsOff,
    setSkillOff,
    savePreview,
    getPreview,
    deletePreview,
    agentsMd,
    listSkills,
    getSkill,
    saveSkills,
    deleteSkill,
    catalogSkills,
    runTool,
    extractOnServer,
    imageDataUrl,
    inferType,
    isTextFile,
    isImageFile,
    validPath,
  };
})();
