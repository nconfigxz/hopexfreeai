// Document files are uploaded as bytes and only referenced in the prompt. Contents are read by server tools on demand.
(() => {
  const byId = (id) => document.getElementById(id);
  const composer = byId('composer');
  const messageNode = byId('message');
  const attachButton = byId('attach');
  const input = byId('image-input');
  const chat = byId('chat');
  const queueNode = byId('queue');
  // One workspace per browser, so files survive reloads and leaving the page.
  let saved = null;
  try { saved = localStorage.getItem('hope-workspace'); } catch { /* storage blocked */ }
  const workspaceId = /^[0-9a-f]{64}$/.test(saved) ? saved
    : Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, '0')).join('');
  try { localStorage.setItem('hope-workspace', workspaceId); } catch { /* storage blocked */ }
  const workspaceHeaders = () => ({ 'X-HopeXAI-Workspace': workspaceId });
  window.hopeWorkspace = { id: workspaceId, headers: workspaceHeaders };
  const MARK = '\n\n\u2063Attached files\u2063\n';
  const MAX_FILE = 50_000_000;
  const MAX_FILES = 10;
  let docs = [];
  let busy = 0;
  let session = 0;
  const list = document.createElement('div');
  list.className = 'attachment';
  list.hidden = true;
  const status = document.createElement('small');
  status.setAttribute('role', 'status');
  byId('attachment').after(list, status);

  function tile(name) {
    const node = document.createElement('div');
    node.className = 'chat-attachment';
    node.title = name;
    Object.assign(node.style, { display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', width: '56px', height: '56px', padding: '3px', overflow: 'hidden', background: '#f2f2f2', border: '1px solid #e8e8e8', color: '#111' });
    const type = document.createElement('b');
    type.textContent = name.includes('.') ? name.split('.').pop().slice(0, 4).toUpperCase() : 'FILE';
    type.style.fontSize = '12px';
    const label = document.createElement('span');
    label.textContent = name;
    Object.assign(label.style, { width: '100%', overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis', textAlign: 'center', fontSize: '9px', color: '#666' });
    node.append(type, label);
    return node;
  }

  async function remove(doc) {
    docs = docs.filter((item) => item !== doc);
    draw();
    fetch(`/api/files/${encodeURIComponent(doc.id)}`, { method: 'DELETE', headers: workspaceHeaders(), credentials: 'same-origin' }).catch(() => {});
    refreshWorkspace();
  }

  function draw() {
    list.hidden = !docs.length;
    list.replaceChildren(...docs.map((doc) => {
      const item = document.createElement('div');
      item.className = 'attachment-item';
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'icon-button';
      button.setAttribute('aria-label', `Remove ${doc.name}`);
      button.textContent = '\u00d7';
      button.addEventListener('click', () => remove(doc));
      item.append(tile(doc.name), button);
      return item;
    }));
  }

  const refreshWorkspace = () => window.hopeFiles?.refresh();

  async function upload(file) {
    if (file.size > MAX_FILE) { window.hopeFiles?.tooLarge(file.name); throw new Error('larger than 50 MB'); }
    const data = await window.hopeFiles.upload(file.name, file, file.type);
    if (!data.file_id || !Number.isInteger(data.size)) throw new Error('The server returned invalid file metadata.');
    return { id: data.file_id, name: data.name || file.name, size: data.size };
  }

  async function add(files) {
    const current = session;
    for (const file of files) {
      if (docs.length >= MAX_FILES) { status.textContent = `You can attach up to ${MAX_FILES} documents.`; break; }
      busy += 1;
      status.textContent = `Uploading ${file.name}\u2026`;
      try {
        const doc = await upload(file);
        if (current !== session) {
          fetch(`/api/files/${encodeURIComponent(doc.id)}`, { method: 'DELETE', headers: workspaceHeaders(), credentials: 'same-origin' }).catch(() => {});
          return;
        }
        docs.push(doc);
        status.textContent = '';
        draw();
        refreshWorkspace();
      } catch (error) {
        status.textContent = `${file.name}: ${error instanceof Error ? error.message : 'upload failed'}`;
      } finally { busy -= 1; }
    }
  }

  const isGuide = (file) => file.name.toLowerCase() === 'agents.md';
  // AGENTS.md is project instructions: it goes to the top of Files, not onto the message.
  async function saveGuide(file) {
    busy += 1;
    status.textContent = 'Saving AGENTS.md\u2026';
    try {
      const list = await (await fetch('/api/files', { headers: workspaceHeaders(), credentials: 'same-origin' })).json();
      const saved = await window.hopeFiles.upload('AGENTS.md', file, 'text/markdown');
      if (!saved) return;
      for (const old of list.files.filter((f) => f.name.toLowerCase() === 'agents.md' && f.file_id !== saved.file_id)) {
        await fetch(`/api/files/${encodeURIComponent(old.file_id)}`, { method: 'DELETE', headers: workspaceHeaders(), credentials: 'same-origin' });
      }
      status.textContent = 'AGENTS.md saved to Files. The agent will follow it.';
      const shown = status.textContent;
      // Clear it after a moment, unless something newer is showing.
      window.setTimeout(() => { if (status.textContent === shown) status.textContent = ''; }, 3000);
      refreshWorkspace();
    } catch (error) {
      status.textContent = `AGENTS.md: ${error instanceof Error ? error.message : 'upload failed'}`;
    } finally { busy -= 1; }
  }

  const isMedia = (file) => /^(image\/(?!svg)|video\/)/.test(file.type);
  const setMedia = (files) => {
    const transfer = new DataTransfer();
    files.forEach((file) => transfer.items.add(file));
    input.files = transfer.files;
  };
  input.removeAttribute('accept');
  attachButton.title = 'Add files';
  attachButton.setAttribute('aria-label', 'Add files');
  document.addEventListener('change', (event) => {
    if (event.target !== input) return;
    const all = Array.from(input.files);
    const guide = all.find(isGuide);
    const picked = all.filter((file) => !isGuide(file));
    if (guide) { setMedia(picked); void saveGuide(guide); }
    const documents = picked.filter((file) => !isMedia(file));
    // Photos and videos still go to the model directly; keep a copy in the workspace too.
    picked.filter((file) => isMedia(file) && file.size <= MAX_FILE).forEach((file) => window.hopeFiles?.upload(file.name, file, file.type).catch(() => {}));
    if (!documents.length) return;
    setMedia(picked.filter(isMedia));
    void add(documents);
  }, true);
  for (const type of ['dragover', 'drop', 'paste']) composer.addEventListener(type, (event) => {
    const data = event.clipboardData || event.dataTransfer;
    if (!data?.types.includes('Files')) return;
    event.preventDefault();
    if (type === 'dragover') return;
    setMedia(Array.from(data.files));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });

  document.addEventListener('submit', (event) => {
    if (event.target !== composer) return;
    if (busy) {
      event.preventDefault();
      event.stopImmediatePropagation();
      status.textContent = 'Still uploading attachments\u2026';
      return;
    }
    if (!docs.length) return;
    const refs = docs.map((doc) => `\u2063file:${doc.id}|${doc.name}`).join('\n');
    messageNode.value = `${messageNode.value.trim() || 'Review the attached files.'}${MARK}${refs}`;
    docs = [];
    status.textContent = '';
    draw();
  }, true);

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
      for (const match of attached.matchAll(/^\u2063file:[A-Za-z0-9_-]{16,64}\|(.+)$/gm)) row.appendChild(tile(match[1]));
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
