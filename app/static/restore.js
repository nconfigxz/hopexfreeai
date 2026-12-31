// When a send fails, turn the restored file text back into attachments.
(() => {
  const byId = (id) => document.getElementById(id);
  const message = byId('message');
  const input = byId('image-input');
  const MARK = '\n\n\u2063Attached files\u2063\n';
  new MutationObserver(() => {
    if (!message.value.includes(MARK)) return;
    const [text, attached] = message.value.split(MARK);
    if (/^\u2063file:[A-Za-z0-9_-]{16,64}\|/m.test(attached)) return;
    const transfer = new DataTransfer();
    for (const block of attached.split(/\n\n(?=\u2063file: )/)) {
      const match = block.match(/^\u2063file: (.+)\n````\n([\s\S]*)\n````$/);
      if (match) transfer.items.add(new File([match[2]], match[1], { type: 'text/plain' }));
    }
    message.value = text === 'Review the attached files.' ? '' : text;
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }).observe(byId('chat'), { childList: true, subtree: true });
})();
