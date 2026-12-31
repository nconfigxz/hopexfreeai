// Document files are uploaded as bytes and only referenced in the prompt. Contents are read by server tools on demand.
(() => {
  const byId = (id) => document.getElementById(id);
  const composer = byId('composer');
  const messageNode = byId('message');
  const attachButton = byId('attach');
  const input = byId('image-input');
  const chat = byId('chat');
  const queueNode = byId('queue');
  const workspaceId = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, '0')).join('');
  const workspaceHeaders = () => ({ 'X-HopeXAI-Workspace': workspaceId });
  window.hopeWorkspace = { id: workspaceId, headers: workspaceHeaders };
  const MARK = '\n\n\u2063Attached files\u2063\n';
  const MAX_FILE = 20_000_000;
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

  const panel = byId('files-panel');
  const toggle = byId('files-toggle');
  const tree = byId('files-tree');
  async function refreshWorkspace() {
    if (!tree || panel.hidden) return;
    tree.textContent = 'Loading files…';
    try {
      const response = await fetch('/api/files', { headers: workspaceHeaders(), credentials: 'same-origin', cache: 'no-store' });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload?.error?.message || 'Could not load files.');
      tree.replaceChildren();
      if (!payload.files?.length) {
        const empty = document.createElement('p');
        empty.className = 'files-empty';
        empty.textContent = 'Send a message to start temporary workspace';
        tree.appendChild(empty);
        return;
      }
      for (const file of payload.files) {
        const row = document.createElement('div');
        row.className = 'workspace-file';
        row.setAttribute('role', 'treeitem');
        const icon = document.createElement('span');
        icon.className = 'workspace-file-icon';
        icon.textContent = file.name.includes('.') ? file.name.split('.').pop().slice(0, 4).toUpperCase() : 'FILE';
        const label = document.createElement('span');
        label.className = 'workspace-file-name';
        label.textContent = file.name;
        label.title = `${file.name} · ${file.size} bytes`;
        const removeButton = document.createElement('button');
        removeButton.type = 'button';
        removeButton.className = 'icon-button';
        removeButton.textContent = '×';
        removeButton.setAttribute('aria-label', `Delete ${file.name}`);
        removeButton.addEventListener('click', async () => {
          await fetch(`/api/files/${encodeURIComponent(file.file_id)}`, { method: 'DELETE', headers: workspaceHeaders(), credentials: 'same-origin' });
          refreshWorkspace();
        });
        row.append(icon, label, removeButton);
        tree.appendChild(row);
      }
    } catch (error) {
      tree.textContent = error instanceof Error ? error.message : 'Could not load files.';
    }
  }
  function setPanel(open) {
    toggle.setAttribute('aria-expanded', String(open));
    if (open) {
      panel.hidden = false;
      requestAnimationFrame(() => panel.classList.add('is-open'));
      refreshWorkspace();
    } else {
      panel.classList.remove('is-open');
      window.setTimeout(() => { if (!panel.classList.contains('is-open')) panel.hidden = true; }, 260);
    }
  }
  toggle.addEventListener('click', () => setPanel(toggle.getAttribute('aria-expanded') !== 'true'));
  byId('files-close').addEventListener('click', () => setPanel(false));

  async function upload(file) {
    if (file.size > MAX_FILE) throw new Error('larger than 20 MB');
    const response = await fetch('/api/files', {
      method: 'POST',
      headers: { ...workspaceHeaders(), 'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name) },
      body: file,
      credentials: 'same-origin',
      cache: 'no-store',
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data?.error?.message || `Upload failed (HTTP ${response.status}).`);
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
    const picked = Array.from(input.files);
    const documents = picked.filter((file) => !isMedia(file));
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
    fetch('/api/workspace', { method: 'DELETE', headers: workspaceHeaders(), credentials: 'same-origin', keepalive: true }).catch(() => {});
    docs = [];
    status.textContent = '';
    draw();
  });
})();
