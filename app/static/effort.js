// Reasoning slider drawn over the level buttons, which stay as the source of truth.
(() => {
  const toggle = document.getElementById('effort');
  const panel = document.getElementById('effort-panel');
  const label = document.getElementById('effort-label');
  toggle.addEventListener('click', () => {
    if (!panel.classList.contains('is-open')) return;
    panel.querySelector('.heat')?.remove();
    const options = [...panel.querySelectorAll('button')];
    const last = options.length - 1;
    const box = document.createElement('div');
    box.className = 'heat';
    box.innerHTML = '<b></b><div class="heat-track"><i></i><span></span><em></em><input type="range" min="0" step="1" aria-label="Reasoning level"></div><small></small>';
    const [name, ticks] = [box.querySelector('b'), box.querySelector('span')];
    const range = box.querySelector('input');
    const fill = box.querySelector('i');
    for (let n = 0; n < 22; n += 1) {
      const dot = document.createElement('s');
      const size = 1.5 + Math.random() * 2.5;
      dot.style.cssText = `left:${Math.random() * 100}%;top:${8 + Math.random() * 78}%;width:${size}px;height:${size}px;animation-delay:-${Math.random() * 4}s;--x:${Math.random() * 30 - 8}px;--y:${Math.random() * 20 - 10}px;--t:${1.8 + Math.random() * 2.2}s`;
      fill.append(dot);
    }
    range.max = Math.max(last, 0);
    range.value = Math.max(0, options.findIndex((o) => o.getAttribute('aria-pressed') === 'true'));
    range.disabled = last < 1;
    ticks.append(...options.map(() => document.createElement('u')));
    box.querySelector('small').textContent = last < 1 ? 'This model has one level' : `${options[0].textContent} to ${options[last].textContent}`;
    const paint = () => {
      const index = Number(range.value);
      const part = last < 1 ? 0 : index / last;
      box.dataset.level = last > 0 && index === last ? 'max' : index === 0 ? 'none' : part <= 0.34 ? 'low' : part <= 0.67 ? 'mid' : 'high';
      box.style.setProperty('--part', part);
      name.textContent = options[index].textContent;
    };
    range.addEventListener('input', () => {
      const option = options[Number(range.value)];
      toggle.value = option.value;
      label.textContent = `Reasoning: ${option.textContent}`;
      options.forEach((o) => o.setAttribute('aria-pressed', String(o === option)));
      paint();
    });
    panel.append(box);
    // Start empty so the bar fills up as the panel opens.
    paint();
    const target = box.style.getPropertyValue('--part');
    box.style.setProperty('--part', 0);
    void fill.offsetWidth;
    requestAnimationFrame(() => box.style.setProperty('--part', target));
  });
})();
