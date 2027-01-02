// Skills sheet: installed skills, supporting file details, and .zip installer.
(() => {
  const byId = (id) => document.getElementById(id);
  const local = () => window.hopeLocal;
  const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };
  const paths = {
    Plus: '<path d="M12 5v14M5 12h14"/>',
    Close: '<path d="M6 6l12 12M18 6L6 18"/>',
    Trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/>',
    Chevron: '<path d="M9 6l6 6-6 6"/>',
  };
  const icon = (name, action) => {
    const button = el('button', { type: 'button', className: 'ws-icon', title: name, onclick: action });
    button.setAttribute('aria-label', name);
    button.innerHTML = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`;
    return button;
  };
  const shut = (dialog) => new Promise((done) => {
    if (!dialog.open || dialog.classList.contains('is-closing')) return done();
    dialog.classList.add('is-closing');
    window.setTimeout(() => { dialog.classList.remove('is-closing'); dialog.close(); done(); }, 190);
  });
  const animated = (dialog) => {
    dialog.addEventListener('cancel', (event) => { event.preventDefault(); shut(dialog); });
    return dialog;
  };
  const outside = (dialog) => (event) => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) shut(dialog);
  };

  const sheet = el('dialog', { className: 'ws-sheet skills-sheet' });
  const listNode = el('div', { className: 'skills-list' });
  const status = el('small', { className: 'ws-status' });
  const addButton = icon('Install a skill', () => openInstaller());
  addButton.classList.add('skills-add');
  addButton.innerHTML = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">${paths.Plus}</svg>`;
  const head = el('div', { className: 'skills-head' },
    el('div', { className: 'skills-title' }, el('b', { textContent: 'Skills' }), el('small', { textContent: 'Installed in this browser' })),
    el('div', { className: 'skills-head-actions' },
      el('button', { type: 'button', className: 'skills-builtin-button', textContent: 'Built in', onclick: () => openBuiltins() }), addButton));
  const note = el('p', { className: 'skills-note', textContent: 'The model can load a skill\'s instructions with use_skill. Supporting files are read on demand and never executed. Tap outside this panel to close it.' });
  sheet.append(head, note, status, listNode);
  animated(sheet);
  sheet.addEventListener('click', outside(sheet));
  document.body.append(sheet);

  let skills = [];
  let drawn = '';
  let shown = new Set();
  let suppressRefresh = false;
  const fail = (error) => { status.textContent = error instanceof Error ? error.message : 'Something went wrong.'; };
  const run = (task) => () => Promise.resolve().then(task).catch(fail);

  function draw() {
    const before = shown;
    shown = new Set(skills.map((skill) => skill.name));
    listNode.replaceChildren();
    if (!skills.length) {
      listNode.append(el('p', { className: 'ws-empty skills-empty' },
        el('b', { textContent: 'No skills installed yet.' }),
        el('span', { textContent: 'Tap + to install a .zip package with SKILL.md or Markdown skill files.' })));
      return;
    }
    for (const skill of skills) {
      const count = (skill.files || []).length;
      const info = el('span', { className: 'skill-info' },
        el('b', { textContent: skill.name }),
        el('small', { textContent: skill.description || 'No description provided.' }),
        ...(count ? [el('em', { textContent: `${count} supporting ${count === 1 ? 'file' : 'files'}` })] : []));
      const chevron = el('span', { className: 'skill-chevron', ariaHidden: 'true' });
      chevron.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths.Chevron}</svg>`;
      const row = el('button', { type: 'button', className: `skill-row${before.has(skill.name) ? '' : ' is-new'}`, onclick: run(() => openDetail(skill)) }, info, chevron);
      row.dataset.skill = skill.name;
      listNode.append(row);
    }
  }

  async function refresh() {
    if (!sheet.open) return;
    const rows = (await local().listSkills()).filter((skill) => !skill.builtin);
    skills = rows;
    const next = JSON.stringify(rows.map((skill) => [skill.name, skill.description, (skill.files || []).length, skill.off]));
    if (next === drawn) return;
    drawn = next;
    draw();
  }

  async function openSheet() {
    status.textContent = '';
    listNode.querySelectorAll('.is-new').forEach((row) => row.classList.remove('is-new'));
    if (!sheet.open) sheet.showModal();
    await refresh();
  }

  // Same sheet again, read only: the skills that ship with Hope.
  async function openBuiltins() {
    const page = animated(el('dialog', { className: 'ws-sheet skills-sheet skills-builtins' }));
    const list = el('div', { className: 'skills-list' }, el('p', { className: 'skills-note', textContent: 'Loading\u2026' }));
    page.append(el('div', { className: 'skills-head' },
      el('div', { className: 'skills-title' }, el('b', { textContent: 'Built in' }), el('small', { textContent: 'Comes with Hope. Read only.' })),
      el('button', { type: 'button', className: 'skills-builtin-button', textContent: 'Back', onclick: () => shut(page) })), list);
    page.addEventListener('click', outside(page));
    page.onclose = () => page.remove();
    document.body.append(page);
    page.showModal();
    try {
      const response = await fetch('/api/skills/builtin');
      if (!response.ok) throw new Error();
      list.replaceChildren(...(await response.json()).skills.map((skill) => el('button', { type: 'button', className: 'skill-row', onclick: run(() => openDetail(skill, true)) },
        el('span', { className: 'skill-info' }, el('b', { textContent: skill.name }), el('small', { textContent: skill.description })))));
    } catch {
      list.replaceChildren(el('p', { className: 'skills-note', textContent: 'Could not load the built-in skills.' }));
    }
  }

  function openDetail(skill, readOnly = false) {
    const detail = animated(el('dialog', { className: 'ws-popup skills-detail' }));
    const title = el('b', { textContent: skill.name });
    const description = el('p', { className: 'skills-detail-desc', textContent: skill.description || 'No description provided.' });
    const instructions = el('pre', { className: 'skills-instructions', textContent: skill.instructions || '' });
    const files = el('div', { className: 'skills-files' });
    if (skill.files?.length) {
      files.append(el('small', { textContent: 'Supporting files (read only, never run)' }));
      for (const file of skill.files) files.append(el('code', { textContent: file.path }));
    }
    const deleteButton = el('button', { type: 'button', className: 'button skills-delete', onclick: run(async () => {
      await shut(detail);
      const confirmed = await confirmDelete(skill.name);
      if (!confirmed) return;
      suppressRefresh = true;
      try {
        await local().deleteSkill(skill.name);
        const row = listNode.querySelector(`.skill-row[data-skill="${CSS.escape(skill.name)}"]`);
        if (row) { row.classList.add('is-leaving'); await new Promise((done) => window.setTimeout(done, 180)); }
        status.textContent = `Deleted ${skill.name}.`;
      } finally { suppressRefresh = false; }
      drawn = '';
      await refresh();
    }) }, el('span', { 'aria-hidden': 'true' }));
    deleteButton.querySelector('span').innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths.Trash}</svg>`;
    deleteButton.append('Delete');
    const close = el('button', { type: 'button', className: 'button button-solid', textContent: 'Close', onclick: () => shut(detail) });
    detail.append(el('div', { className: 'skills-detail-head' }, title, close), description, files, instructions,
      ...(readOnly ? [] : [el('div', { className: 'skills-detail-foot' }, deleteButton)]));
    detail.addEventListener('click', outside(detail));
    detail.onclose = () => detail.remove();
    document.body.append(detail);
    detail.showModal();
  }

  function confirmDelete(name) {
    return new Promise((done) => {
      const box = animated(el('dialog', { className: 'ws-popup' }));
      let result = false;
      box.append(el('form', { onsubmit: (event) => { event.preventDefault(); result = true; shut(box); } },
        el('b', { textContent: `Delete ${name}?` }),
        el('small', { textContent: 'Its instructions and supporting files will be removed from this browser.' }),
        el('div', { className: 'ws-buttons' },
          el('button', { type: 'button', className: 'button', textContent: 'Cancel', onclick: () => shut(box) }),
          el('button', { type: 'submit', className: 'button button-solid', textContent: 'Delete' }))));
      box.onclose = () => { box.remove(); done(result); };
      document.body.append(box);
      box.showModal();
    });
  }

  function openInstaller() {
    status.textContent = '';
    const dialog = animated(el('dialog', { className: 'ws-popup skills-installer' }));
    const input = el('input', { type: 'file', accept: '.zip,application/zip', className: 'skills-input' });
    const fileName = el('span', { className: 'skills-file-name', textContent: 'No file chosen' });
    const drop = el('label', { className: 'skills-drop' }, input, fileName);
    const error = el('p', { className: 'skills-error', role: 'alert' });
    const installButton = el('button', { type: 'submit', className: 'button button-solid', textContent: 'Install', disabled: true });
    const cancel = el('button', { type: 'button', className: 'button', textContent: 'Cancel', onclick: () => shut(dialog) });
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      fileName.textContent = file ? file.name : 'No file chosen';
      installButton.disabled = !file;
      error.textContent = '';
    });
    const form = el('form', { onsubmit: async (event) => {
      event.preventDefault();
      const file = input.files?.[0];
      if (!file) return;
      installButton.disabled = true;
      cancel.disabled = true;
      installButton.textContent = 'Installing\u2026';
      error.textContent = '';
      try {
        const response = await fetch('/api/skills/import', {
          method: 'POST', body: file, credentials: 'same-origin', cache: 'no-store',
          headers: { 'Content-Type': 'application/zip', ...(window.hopeWorkspace?.headers?.() || {}) },
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data?.error?.message || `Could not install that skill (HTTP ${response.status}).`);
        if (!Array.isArray(data.skills) || !data.skills.length) throw new Error('That package contained no usable skills.');
        const saved = await local().saveSkills(data.skills);
        drawn = '';
        await shut(dialog);
        await refresh();
        status.textContent = `Installed ${saved.map((skill) => skill.name).join(', ')}.`;
      } catch (failure) {
        error.textContent = failure instanceof Error ? failure.message : 'Could not install that skill.';
        installButton.disabled = false;
        cancel.disabled = false;
        installButton.textContent = 'Install';
      }
    } },
      el('div', { className: 'skills-installer-head' },
        el('b', { textContent: 'Install skills' })),
      el('small', { className: 'skills-installer-note', textContent: 'Choose a .zip package with SKILL.md files or flat Markdown skill files. Tap outside this panel to close it.' }),
      drop, error,
      el('div', { className: 'ws-buttons' }, cancel, installButton));
    dialog.addEventListener('click', outside(dialog));
    dialog.append(form);
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
  }

  byId('skills-open').addEventListener('click', run(openSheet));
  window.addEventListener('hope-local-changed', (event) => {
    if (event.detail?.kind !== 'skills' || suppressRefresh) return;
    if (sheet.open) refresh().catch(fail);
  });
  window.hopeSkills = { refresh: () => refresh().catch(fail), open: run(openSheet) };
})();
