// File attachments through the + button: text is extracted in the browser and sent with the message.
(() => {
  const byId = (id) => document.getElementById(id);
  const composer = byId('composer');
  const messageNode = byId('message');
  const attachButton = byId('attach');
  const imageInput = byId('image-input');
  const chat = byId('chat');
  const queueNode = byId('queue');
  const MAX_FILE = 20e6; // bytes per picked file
  const MAX_TEXT = 300000; // characters per message
  const MAX_ENTRY = 10e6; // unpacked bytes per archive entry
  const MAX_UNPACKED = 50e6;
  const MAX_ENTRIES = 200;
  const MARK = '\n\n\u2063Attached files\u2063\n';
  let docs = [];
  let busy = 0;
  let session = 0;

  const list = document.createElement('div');
  list.className = 'attachment';
  list.hidden = true;
  const status = document.createElement('small');
  status.setAttribute('role', 'status');
  byId('attachment').after(list, status);

  // Square tile in the same size as the image thumbnails.
  function tile(name) {
    const node = document.createElement('div');
    node.className = 'chat-attachment';
    node.title = name;
    Object.assign(node.style, {
      display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center',
      width: '56px', height: '56px', padding: '3px', overflow: 'hidden', background: '#f2f2f2',
      border: '1px solid #e8e8e8', color: '#111',
    });
    const type = document.createElement('b');
    type.textContent = name.includes('.') ? name.split('.').pop().slice(0, 4).toUpperCase() : 'FILE';
    type.style.fontSize = '12px';
    const label = document.createElement('span');
    label.textContent = name;
    Object.assign(label.style, { width: '100%', overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis', textAlign: 'center', fontSize: '9px', color: '#666' });
    node.append(type, label);
    return node;
  }

  function draw() {
    list.hidden = !docs.length;
    list.replaceChildren(...docs.map((doc) => {
      const item = document.createElement('div');
      item.className = 'attachment-item';
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'icon-button';
      remove.setAttribute('aria-label', `Remove ${doc.name}`);
      remove.textContent = '\u00d7';
      remove.addEventListener('click', () => { docs = docs.filter((d) => d !== doc); draw(); });
      item.append(tile(doc.name), remove);
      return item;
    }));
  }

  async function inflate(bytes, format, limit) {
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format)).getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) {
        await reader.cancel();
        throw new Error('unpacked data is too large');
      }
      chunks.push(value);
    }
    return new Uint8Array(await new Blob(chunks).arrayBuffer());
  }

  function decode(bytes) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
    if (bytes.subarray(0, 8000).includes(0)) return null;
    const text = new TextDecoder().decode(bytes);
    const bad = (text.slice(0, 8000).match(/\uFFFD/g) || []).length;
    return bad > Math.min(text.length, 8000) * 0.1 ? null : text;
  }

  function zipEntries(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let end = bytes.length - 22;
    while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end -= 1;
    if (end < 0) throw new Error('damaged ZIP');
    const entries = [];
    let at = view.getUint32(end + 16, true);
    for (let i = view.getUint16(end + 10, true); i > 0; i -= 1) {
      if (at + 46 > bytes.length || view.getUint32(at, true) !== 0x02014b50) break;
      const nameLength = view.getUint16(at + 28, true);
      const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
      const flags = view.getUint16(at + 8, true);
      const method = view.getUint16(at + 10, true);
      const size = view.getUint32(at + 20, true);
      const local = view.getUint32(at + 42, true);
      at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
      if (name.endsWith('/')) continue;
      entries.push({
        name,
        async read() {
          if (flags & 1) throw new Error('password protected');
          const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
          const data = bytes.subarray(start, start + size);
          if (method === 0) return data;
          if (method === 8) return inflate(data, 'deflate-raw', MAX_ENTRY);
          throw new Error('unsupported compression');
        },
      });
    }
    return entries;
  }

  function xmlText(xml) {
    const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
    return xml
      .replace(/<(script|style)[\s\S]*?<\/\1>/g, '')
      .replace(/<\/(w:p|a:p|text:p|text:h|p|h\d|li|tr|div|row)>|<br\s*\/?>/g, '\n')
      .replace(/<\/(w:tc|table:table-cell|c)>|<w:tab\/>/g, '\t')
      .replace(/<[^>]+>/g, '')
      .replace(/&(#x?[\da-f]+|\w+);/gi, (all, e) => {
        if (e[0] !== '#') return entities[e] ?? all;
        const code = e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
        return code <= 0x10ffff ? String.fromCodePoint(code) : all;
      })
      .replace(/\n{3,}/g, '\n\n');
  }

  async function office(entries, ext) {
    const wanted = {
      docx: /^word\/(document|header\d*|footer\d*|footnotes)\.xml$/,
      pptx: /^ppt\/(slides\/slide|notesSlides\/notesSlide)\d+\.xml$/,
      xlsx: /^xl\/worksheets\/sheet\d+\.xml$/,
      odt: /^content\.xml$/,
      ods: /^content\.xml$/,
      odp: /^content\.xml$/,
      epub: /\.x?html?$/i,
    }[ext];
    const xml = async (entry) => new TextDecoder().decode(await entry.read());
    let shared = [];
    const strings = entries.find((e) => e.name === 'xl/sharedStrings.xml');
    if (strings) shared = [...(await xml(strings)).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => xmlText(m[1]));
    const parts = [];
    let total = 0;
    const picked = entries.filter((e) => wanted.test(e.name))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    for (const entry of picked) {
      if (total > MAX_TEXT) break;
      let body = await xml(entry);
      if (ext === 'xlsx') {
        body = [...body.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].map((row) => [...row[1].matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)].map(([, attrs, inner = '']) => {
          const value = inner.match(/<v>([\s\S]*?)<\/v>/)?.[1];
          if (/t="s"/.test(attrs)) return shared[value] ?? '';
          return xmlText(value ?? inner);
        }).join('\t')).join('\n');
      } else body = xmlText(body);
      parts.push(`[${entry.name}]\n${body.trim()}`);
      total += body.length;
    }
    return parts.join('\n\n');
  }

  // Basic PDF text: works for simple PDFs, not scans or CID-encoded fonts.
  async function pdf(bytes) {
    const raw = new TextDecoder('latin1').decode(bytes);
    const escapes = { n: '\n', r: '', t: '\t', b: '', f: '' };
    const unescape = (s) => s.replace(/\\([0-7]{1,3}|[\s\S])/g, (_, c) => (/^[0-7]/.test(c) ? String.fromCharCode(parseInt(c, 8)) : escapes[c] ?? c));
    const stream = /stream\r?\n/g;
    let out = '';
    let match;
    while ((match = stream.exec(raw)) && out.length <= MAX_TEXT) {
      const start = match.index + match[0].length;
      const end = raw.indexOf('endstream', start);
      if (end < 0) break;
      stream.lastIndex = end + 9;
      const header = raw.slice(Math.max(0, match.index - 300), match.index);
      let body = raw.slice(start, end);
      if (header.includes('FlateDecode')) {
        try {
          const trimmed = bytes.subarray(start, start + body.replace(/\r?\n$/, '').length);
          body = new TextDecoder('latin1').decode(await inflate(trimmed, 'deflate', MAX_ENTRY));
        } catch (_) { continue; }
      }
      for (const [block] of body.matchAll(/\bBT\b[\s\S]*?\bET\b/g)) {
        for (const [token, text] of block.matchAll(/\(((?:\\[\s\S]|[^\\)])*)\)|T\*|T[dD]\b/g)) {
          out += text === undefined ? (token ? ' ' : '') : unescape(text);
        }
        out += '\n';
      }
    }
    const readable = (out.match(/[\p{L}\p{N}\s\p{P}]/gu) || []).length;
    if (!out.trim() || readable < out.length * 0.7) throw new Error('no readable text in this PDF (scanned or unsupported fonts)');
    return out;
  }

  async function extract(name, bytes, depth, budget) {
    const ext = name.split('.').pop().toLowerCase();
    if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return pdf(bytes);
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
      if (depth > 2) return '[nested too deep]';
      const inner = name.replace(/\.tgz$/i, '.tar').replace(/\.gz$/i, '');
      return extract(inner, await inflate(bytes, 'gzip', MAX_UNPACKED), depth + 1, budget);
    }
    const isTar = new TextDecoder().decode(bytes.subarray(257, 262)) === 'ustar';
    const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
    if (isZip && /^(docx|xlsx|pptx|odt|ods|odp|epub)$/.test(ext)) return office(zipEntries(bytes), ext);
    if (isZip || isTar) {
      if (depth > 2) return '[nested too deep]';
      let entries;
      if (isZip) entries = zipEntries(bytes);
      else {
        entries = [];
        for (let at = 0; at + 512 <= bytes.length && bytes[at];) {
          const field = (from, length) => new TextDecoder().decode(bytes.subarray(at + from, at + from + length)).split('\0')[0];
          const size = parseInt(field(124, 12).trim(), 8) || 0;
          const data = bytes.subarray(at + 512, at + 512 + size);
          if (['', '0'].includes(field(156, 1))) entries.push({ name: field(0, 100), read: async () => data });
          at += 512 + Math.ceil(size / 512) * 512;
        }
      }
      const parts = [`Archive with ${entries.length} files:\n${entries.slice(0, 1000).map((e) => e.name).join('\n')}`];
      for (const entry of entries) {
        if (/(^|\/)(node_modules|\.git|__pycache__|__MACOSX)\//.test(entry.name)) continue;
        if (budget.entries >= MAX_ENTRIES || budget.bytes >= MAX_UNPACKED || budget.text >= MAX_TEXT) {
          parts.push('[remaining files skipped: limit reached]');
          break;
        }
        budget.entries += 1;
        try {
          const data = await entry.read();
          budget.bytes += data.length;
          const text = await extract(entry.name, data, depth + 1, budget);
          budget.text += text.length;
          parts.push(`=== ${entry.name} ===\n${text}`);
        } catch (error) {
          parts.push(`=== ${entry.name} ===\n[skipped: ${error.message}]`);
        }
      }
      return parts.join('\n\n');
    }
    const text = decode(bytes);
    if (text !== null) return text;
    // Legacy Office and unknown binaries: keep whatever readable strings exist.
    const strings = new TextDecoder(/^(doc|xls|ppt)$/.test(ext) ? 'utf-16le' : 'latin1').decode(bytes)
      .match(/[\x20-\x7e\t\r\n]{5,}/g);
    return `[binary file, ${bytes.length} bytes; partial strings only]\n${(strings || []).join('\n').slice(0, 20000)}`;
  }

  const isMedia = (file) => /^(image\/(?!svg)|video\/)/.test(file.type);

  async function add(files) {
    const current = session;
    for (const file of files) {
      busy += 1;
      status.textContent = `Reading ${file.name}\u2026`;
      try {
        if (file.size > MAX_FILE) throw new Error('larger than 20 MB');
        const bytes = new Uint8Array(await file.arrayBuffer());
        let text = await extract(file.name, bytes, 0, { entries: 0, bytes: 0, text: 0 });
        if (current !== session) return;
        const room = MAX_TEXT - docs.reduce((sum, d) => sum + d.text.length, 0);
        if (room <= 0) throw new Error('attachment text limit reached');
        const cut = text.length > room;
        if (cut) text = `${text.slice(0, room)}\n[truncated]`;
        docs.push({ name: file.name, text });
        status.textContent = cut ? `${file.name} was truncated to fit.` : '';
        draw();
      } catch (error) {
        status.textContent = `${file.name}: ${error.message}`;
      } finally {
        busy -= 1;
      }
    }
  }

  function setMedia(files) {
    const transfer = new DataTransfer();
    files.forEach((file) => transfer.items.add(file));
    imageInput.files = transfer.files;
  }

  // The + button accepts everything.
  imageInput.removeAttribute('accept');
  attachButton.title = 'Add files';
  attachButton.setAttribute('aria-label', 'Add files');

  // Runs before the chat's handler: take the documents and leave it the images and videos.
  document.addEventListener('change', (event) => {
    if (event.target !== imageInput) return;
    const picked = Array.from(imageInput.files);
    const others = picked.filter((file) => !isMedia(file));
    if (!others.length) return;
    setMedia(picked.filter(isMedia));
    add(others);
  }, true);

  for (const type of ['dragover', 'drop', 'paste']) {
    composer.addEventListener(type, (event) => {
      const data = event.clipboardData || event.dataTransfer;
      if (!data?.types.includes('Files')) return;
      event.preventDefault();
      if (type === 'dragover') return;
      setMedia(Array.from(data.files));
      imageInput.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }

  // Runs before the chat's own submit handler and adds the file text to the message.
  document.addEventListener('submit', (event) => {
    if (event.target !== composer) return;
    if (busy) {
      event.preventDefault();
      event.stopPropagation();
      status.textContent = 'Still reading files\u2026';
      return;
    }
    if (!docs.length) return;
    const attached = docs.map((d) => `\u2063file: ${d.name}\n\`\`\`\`\n${d.text}\n\`\`\`\``).join('\n\n');
    messageNode.value = `${messageNode.value.trim() || 'Review the attached files.'}${MARK}${attached}`;
    docs = [];
    status.textContent = '';
    draw();
  }, true);

  // Show file tiles instead of the file text in sent and queued messages.
  new MutationObserver((changes) => {
    for (const node of changes.flatMap((change) => Array.from(change.addedNodes))) {
      if (!node.classList?.contains('chat-user') || !node.textContent.includes(MARK)) continue;
      const [message, attached] = node.textContent.split(MARK);
      let row = node.previousElementSibling;
      if (!row?.classList.contains('chat-attachments')) {
        row = document.createElement('div');
        row.className = 'chat-attachments';
        node.before(row);
      }
      for (const match of attached.matchAll(/^\u2063file: (.+)$/gm)) row.appendChild(tile(match[1]));
      node.textContent = message;
      chat.scrollTop = chat.scrollHeight;
    }
  }).observe(chat, { childList: true });

  new MutationObserver(() => {
    for (const label of queueNode.querySelectorAll('span')) {
      if (label.textContent.includes(MARK)) label.textContent = `[files] ${label.textContent.split(MARK)[0]}`;
    }
  }).observe(queueNode, { childList: true });

  window.addEventListener('pagehide', () => {
    session += 1;
    docs = [];
    status.textContent = '';
    draw();
  });
})();
