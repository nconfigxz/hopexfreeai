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
      dot.dataset.x = Math.random();
      dot.style.cssText = `left:${dot.dataset.x * 100}%;top:${8 + Math.random() * 78}%;width:${size}px;height:${size}px;animation-delay:-${Math.random() * 4}s;opacity:${0.35 + Math.random() * 0.65}`;
      fill.append(dot);
    }
    range.max = Math.max(last, 0);
    range.value = Math.max(0, options.findIndex((o) => o.getAttribute('aria-pressed') === 'true'));
    range.disabled = last < 1;
    ticks.append(...options.map(() => document.createElement('u')));
    box.querySelector('small').textContent = last < 1 ? 'This model has one level' : `${options[0].textContent} to ${options[last].textContent}`;
    const levels = options.filter((option) => option.value !== 'off' && option.value !== 'default');
    const paint = () => {
      const index = Number(range.value);
      const option = options[index];
      const part = last < 1 ? 0 : index / last;
      let level = 'none';
      if (option.value === 'default') {
        level = 'default';
      } else if (option.value !== 'off') {
        // Keep the existing heat colors for reasoning levels; Default just adds a stop before them.
        const stop = levels.indexOf(option) + 1;
        const span = levels.length;
        const ratio = span ? stop / span : 0;
        level = span > 0 && stop === span ? 'max' : ratio <= 0.34 ? 'low' : ratio <= 0.67 ? 'mid' : 'high';
      }
      box.dataset.level = level;
      box.style.setProperty('--part', part);
      name.textContent = option.textContent;
    };
    range.addEventListener('input', () => {
      const option = options[Number(range.value)];
      toggle.value = option.value;
      label.textContent = `Reasoning: ${option.textContent}`;
      options.forEach((o) => o.setAttribute('aria-pressed', String(o === option)));
      paint();
    });
    panel.append(box);
    // Dots drift right; the speed eases toward the level's so they never jump.
    const speeds = { none: 0, default: 0.08, low: 0.06, mid: 0.12, high: 0.22, max: 0.5 };
    const dots = matchMedia('(prefers-reduced-motion: reduce)').matches ? [] : [...fill.children];
    let speed = 0;
    let before = performance.now();
    const drift = (now) => {
      if (!box.isConnected || !panel.classList.contains('is-open')) return;
      const seconds = Math.min((now - before) / 1000, 0.05);
      before = now;
      speed += (speeds[box.dataset.level] - speed) * Math.min(seconds * 3, 1);
      for (const dot of dots) {
        dot.dataset.x = (Number(dot.dataset.x) + speed * seconds) % 1;
        dot.style.left = `${dot.dataset.x * 100}%`;
      }
      requestAnimationFrame(drift);
    };
    requestAnimationFrame(drift);
    // Start empty so the bar fills up as the panel opens.
    paint();
    const target = box.style.getPropertyValue('--part');
    box.style.setProperty('--part', 0);
    void fill.offsetWidth;
    requestAnimationFrame(() => box.style.setProperty('--part', target));
  });
})();
