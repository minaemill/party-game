// Helpers shared by the host and player screens.

const AVATARS = ['🦁', '🐼', '🦊', '🐸', '🐙', '🦄']; // one character per player slot
const LEVEL_LABELS = { easy: 'تسخين 😎', medium: 'سخّنت 🌶️', hard: 'ولّعت 🔥' };

// Small DOM helper: el('div', 'card', 'text', [children])
function el(tag, cls, text, children) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  for (const child of children || []) if (child) node.appendChild(child);
  return node;
}

function avatar(index, extraClass) {
  return el('span', 'avatar c' + index + (extraClass ? ' ' + extraClass : ''), AVATARS[index]);
}

// Level badge, "question 3 of 45" and a progress bar.
function questionHeader(s) {
  const fill = el('div', 'progress-fill');
  fill.style.width = (s.number / s.total) * 100 + '%';
  return el('div', 'q-header', null, [
    el('div', 'q-meta', null, [
      el('span', 'badge ' + s.level, LEVEL_LABELS[s.level] || ''),
      el('span', 'q-count', 'سؤال ' + s.number + ' من ' + s.total),
    ]),
    el('div', 'progress', null, [fill]),
  ]);
}

// Replace the screen. Entrance animations only play when `key` changes (a new screen),
// not on every small update such as the vote counter.
let lastScreenKey = null;
function show(app, key, nodes) {
  const fresh = key !== lastScreenKey;
  lastScreenKey = key;
  app.classList.toggle('enter', fresh);
  app.replaceChildren(...nodes);
  return fresh;
}

// Arabic yes/no dialog (the browser's own confirm box would show English buttons).
function ask(text, onYes) {
  const overlay = el('div', 'overlay');
  const yes = el('button', 'danger', 'أيوه');
  const no = el('button', 'ghost', 'لا');
  yes.onclick = () => {
    overlay.remove();
    onYes();
  };
  no.onclick = () => overlay.remove();
  overlay.appendChild(el('div', 'dialog', null, [el('p', null, text), el('div', 'dialog-buttons', null, [yes, no])]));
  document.body.appendChild(overlay);
}

// Falling confetti for results and the final screen.
function confetti() {
  const layer = el('div', 'confetti');
  const bits = ['🎉', '🎊', '✨', '⭐', '🎈', '💜', '💛'];
  for (let i = 0; i < 36; i++) {
    const bit = el('span', null, bits[i % bits.length]);
    bit.style.left = Math.random() * 100 + '%';
    bit.style.animationDelay = Math.random() * 0.8 + 's';
    bit.style.animationDuration = 2.2 + Math.random() * 1.8 + 's';
    bit.style.fontSize = 1.2 + Math.random() * 1.6 + 'rem';
    layer.appendChild(bit);
  }
  document.body.appendChild(layer);
  setTimeout(() => layer.remove(), 5000);
}

// Slow floating shapes behind everything.
(function decor() {
  const layer = el('div', 'decor');
  ['🎈', '⭐', '🎉', '✨', '🎊', '💫', '🎈', '⭐'].forEach((shape, i) => {
    const bit = el('span', null, shape);
    bit.style.left = 4 + i * 12.5 + '%';
    bit.style.animationDelay = -i * 2.3 + 's';
    bit.style.animationDuration = 14 + (i % 4) * 3 + 's';
    layer.appendChild(bit);
  });
  document.body.prepend(layer);
})();
