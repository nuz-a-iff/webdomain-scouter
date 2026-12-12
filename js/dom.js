export const $ = (id) => document.getElementById(id);

export function showToast(msg, type = 'info') {
  const container = $('toastContainer');
  if (!container) return;
  const colors = {
    info: 'bg-slate-800 border-slate-700 text-slate-100',
    success: 'bg-emerald-950/90 border-emerald-700/70 text-emerald-200',
    warn: 'bg-amber-950/90 border-amber-700/70 text-amber-200',
    error: 'bg-rose-950/90 border-rose-700/70 text-rose-200'
  };
  const el = document.createElement('div');
  el.className = `pointer-events-auto px-3.5 py-2.5 rounded-xl border text-xs font-medium shadow-lg transition-all duration-300 ${colors[type] || colors.info}`;
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 300);
  }, 3200);
}

/** Screen-reader announcement via the hidden live region. */
export function announce(msg) {
  const el = $('srStatus');
  if (!el) return;
  el.textContent = '';
  setTimeout(() => {
    el.textContent = msg;
  }, 50);
}

const toPascal = (s) => s.replace(/(^|[-_])(\w)/g, (_, __, c) => c.toUpperCase());

/**
 * Replace <i data-lucide> placeholders under `root` only.
 * (lucide.createIcons() always rescans the whole document, so this does the
 * same swap scoped to the changed card.)
 */
export function refreshIcons(root = document) {
  const lib = window.lucide;
  if (!lib?.icons || !lib.createElement) return;
  root.querySelectorAll('i[data-lucide]').forEach((el) => {
    const name = el.getAttribute('data-lucide');
    const node = lib.icons[toPascal(name)];
    if (!node) return;
    const [tag, baseAttrs, children] = node;
    const attrs = { ...baseAttrs };
    for (const a of el.attributes) attrs[a.name] = a.value;
    attrs.class = `lucide lucide-${name} ${el.getAttribute('class') || ''}`.trim();
    el.replaceWith(lib.createElement([tag, attrs, children]));
  });
}

export function downloadText(filename, text, mime) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
}

/**
 * Keyed list patching: only cards whose HTML changed are replaced,
 * so a finished lookup re-renders one card instead of the whole list.
 */
export function patchList(container, items, keyFn, htmlFn, emptyHtml) {
  if (!items.length) {
    container.innerHTML = emptyHtml;
    container._keyed = null;
    return;
  }
  if (!container._keyed) {
    container.innerHTML = '';
    container._keyed = new Map();
  }
  const map = container._keyed;
  const seen = new Set();
  const changed = [];
  let prev = null;
  for (const item of items) {
    const key = keyFn(item);
    seen.add(key);
    const html = htmlFn(item).trim();
    let entry = map.get(key);
    if (!entry || entry.html !== html) {
      const tpl = document.createElement('template');
      tpl.innerHTML = html;
      const el = tpl.content.firstElementChild;
      changed.push(el);
      if (entry) entry.el.replaceWith(el);
      entry = { el, html };
      map.set(key, entry);
    }
    const expected = prev ? prev.nextElementSibling : container.firstElementChild;
    if (expected !== entry.el) container.insertBefore(entry.el, expected);
    prev = entry.el;
  }
  for (const [key, entry] of map) {
    if (!seen.has(key)) {
      entry.el.remove();
      map.delete(key);
    }
  }
  changed.forEach((el) => refreshIcons(el));
}

// Modal with focus trap + Escape --------------------------------------------
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function trapKeys(e) {
  const modal = e.currentTarget;
  if (e.key === 'Escape') {
    e.preventDefault();
    closeModal(modal);
    return;
  }
  if (e.key !== 'Tab') return;
  const nodes = [...modal.querySelectorAll(FOCUSABLE)].filter((n) => n.offsetParent !== null);
  if (!nodes.length) {
    e.preventDefault();
    return;
  }
  const first = nodes[0];
  const last = nodes[nodes.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

function backdropClick(e) {
  if (e.target === e.currentTarget) closeModal(e.currentTarget);
}

export function openModal(modal, opener) {
  modal._opener = opener || document.activeElement;
  modal.classList.remove('hidden');
  modal.addEventListener('keydown', trapKeys);
  modal.addEventListener('click', backdropClick);
  const first = modal.querySelector(FOCUSABLE);
  (first || modal).focus();
}

export function closeModal(modal) {
  modal.classList.add('hidden');
  modal.removeEventListener('keydown', trapKeys);
  modal.removeEventListener('click', backdropClick);
  modal._opener?.focus?.();
}

export const isModalOpen = (modal) => !modal.classList.contains('hidden');
