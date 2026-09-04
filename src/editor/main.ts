// Visual editor. Injected into the proxied target page.
// Flow: hover highlights an element -> click selects it -> side panel lets you
// edit text/html/style/attribute/hide -> save collects every change as a variant.

interface Cfg {
  targetUrl: string;
  variants: { id: string; name: string; traffic: number }[];
  apiBase: string;
}

// --- Element.onClick polyfill (keeps the builder terse) -------------------
declare global {
  // eslint-disable-next-line @typescript-eslint/no-empty-interface
  interface HTMLElement {
    onClick(fn: () => void): HTMLElement;
  }
}
HTMLElement.prototype.onClick = function (this: HTMLElement, fn: () => void) {
  this.addEventListener('click', (e) => { e.preventDefault(); fn(); });
  return this;
};

interface Change {
  selector: string;
  type: 'text' | 'html' | 'style' | 'attribute' | 'hide';
  property?: string;
  value: string;
}

import { EDITOR_CSS } from './styles.js';

const cfg = (window as unknown as { __AB_CONFIG__: Cfg & { devtool?: boolean } }).__AB_CONFIG__;

// If devtool mode is active, the bridge handles page interaction and the
// devtool panel renders the UI — skip the inline editor entirely.
if (cfg.devtool) {
  console.log('[ab] devtool mode — inline editor disabled');
} else {
initInlineEditor();
}

function initInlineEditor() {
const changes = new Map<string, Change>(); // keyed by selector

// --- DOM helpers ------------------------------------------------------------
function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, kids: (Node | string)[] = []): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  for (const k of kids) n.append(k);
  return n;
}

/** Build a robust, unique-ish selector for an element. */
function selectorFor(node: Element): string {
  const parts: string[] = [];
  let cur: Element | null = node;
  while (cur && cur.nodeType === 1 && cur !== document.body) {
    let part = cur.tagName.toLowerCase();
    const id = cur.id?.trim();
    if (id) {
      part = `#${CSS.escape(id)}`;
      parts.unshift(part);
      break; // id is unique; stop
    }
    const cls = [...cur.classList]
      .filter((c) => !c.startsWith('ab-'))
      .map((c) => `.${CSS.escape(c)}`)
      .join('');
    part += cls;
    const parent: Element | null = cur.parentElement;
    if (parent) {
      const sameTag = [...parent.children].filter((c) => c.tagName === cur!.tagName);
      if (sameTag.length > 1) part += `:nth-of-type(${sameTag.indexOf(cur as Element) + 1})`;
    }
    parts.unshift(part);
    cur = parent;
  }
  return parts.join(' > ');
}

// --- Highlight + selection --------------------------------------------------
let hovered: HTMLElement | null = null;
let selected: HTMLElement | null = null;
const HIGHLIGHT = 'data-ab-hover';

function setHover(node: HTMLElement | null) {
  if (hovered && hovered !== selected) hovered.removeAttribute(HIGHLIGHT);
  hovered = node;
  if (hovered && hovered !== selected) hovered.setAttribute(HIGHLIGHT, '');
}

// --- Editor UI --------------------------------------------------------------
const panel = el('div', { id: 'ab-panel' });
const style = el('style', {}, [EDITOR_CSS]);
document.head.append(style);
document.body.append(panel);

function renderPanel() {
  panel.replaceChildren();
  if (!selected) {
    panel.append(el('div', { class: 'ab-empty' }, ['Hover and click any element on the page to edit it.']));
    return;
  }
  const sel = selectorFor(selected);
  const existing = changes.get(sel);

  panel.append(el('div', { class: 'ab-hdr' }, [
    el('span', { class: 'ab-sel' }, [sel]),
    el('button', { class: 'ab-x', type: 'button' }, ['✕']).onClick(() => {
      selected?.removeAttribute('data-ab-selected');
      selected = null;
      renderPanel();
    }),
  ]));

  // Change type tabs
  const type: Change['type'] = existing?.type ?? 'text';
  const tabs: Change['type'][] = ['text', 'html', 'style', 'attribute', 'hide'];
  const tabRow = el('div', { class: 'ab-tabs' });
  for (const t of tabs) {
    const b = el('button', { class: 'ab-tab' + (t === type ? ' active' : ''), type: 'button' }, [t]);
    b.onClick(() => { applyType(t); });
    tabRow.append(b);
  }
  panel.append(tabRow);

  // Inputs per type
  if (type === 'text' || type === 'html') {
    const ta = el('textarea', { class: 'ab-input', rows: '5' }, [existing?.value ?? (type === 'text' ? (selected as HTMLElement).textContent ?? '' : (selected as HTMLElement).innerHTML ?? '')]);
    panel.append(ta);
    ta.oninput = () => stage(sel, { selector: sel, type, value: ta.value });
  } else if (type === 'style') {
    const prop = el('input', { class: 'ab-input', placeholder: 'property (e.g. color)', value: existing?.property ?? 'color' });
    const val = el('input', { class: 'ab-input', placeholder: 'value (e.g. #ff5500)', value: existing?.value ?? '' });
    panel.append(prop, val);
    const sync = () => stage(sel, { selector: sel, type, property: prop.value, value: val.value });
    prop.oninput = sync; val.oninput = sync;
  } else if (type === 'attribute') {
    const prop = el('input', { class: 'ab-input', placeholder: 'attribute (e.g. href)', value: existing?.property ?? '' });
    const val = el('input', { class: 'ab-input', placeholder: 'value', value: existing?.value ?? '' });
    panel.append(prop, val);
    const sync = () => stage(sel, { selector: sel, type, property: prop.value, value: val.value });
    prop.oninput = sync; val.oninput = sync;
  } else {
    panel.append(el('div', { class: 'ab-note' }, ['This element will be hidden.']));
    stage(sel, { selector: sel, type: 'hide', value: 'none' });
  }

  // Live preview of staged change
  if (existing) preview(sel, existing);
}

function applyType(t: Change['type']) {
  if (!selected) return;
  const sel = selectorFor(selected);
  const cur = changes.get(sel);
  stage(sel, { selector: sel, type: t, property: cur?.property, value: cur?.value ?? '' });
  renderPanel();
}

function stage(sel: string, c: Change) {
  changes.set(sel, c);
  preview(sel, c);
  renderSave();
}

function preview(sel: string, c: Change) {
  const node = document.querySelector<HTMLElement>(sel);
  if (!node) return;
  switch (c.type) {
    case 'text': node.textContent = c.value; break;
    case 'html': node.innerHTML = c.value; break;
    case 'style': if (c.property) node.style.setProperty(c.property, c.value); break;
    case 'attribute': if (c.property) node.setAttribute(c.property, c.value); break;
    case 'hide': node.style.display = 'none'; break;
  }
}

// --- Save bar ---------------------------------------------------------------
const saveBar = el('div', { class: 'ab-save' });
document.body.append(saveBar);
function renderSave() {
  saveBar.replaceChildren();
  if (!changes.size) return;
  const name = el('input', { class: 'ab-save-name', placeholder: 'Variant name', value: 'Variant ' + new Date().toLocaleTimeString() });
  const traffic = el('input', { class: 'ab-save-traffic', type: 'number', min: '0', max: '100', value: '50' });
  const btn = el('button', { class: 'ab-save-btn', type: 'button' }, ['Save variant']);
  const status = el('span', { class: 'ab-save-status' });
  btn.onClick(async () => {
    btn.disabled = true; status.textContent = 'Saving…';
    try {
      const res = await fetch(`${cfg.apiBase}/api/variants`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          url: cfg.targetUrl,
          name: name.value || 'Untitled',
          traffic: Number(traffic.value) || 0,
          changes: [...changes.values()],
        }),
      });
      if (!res.ok) throw new Error(String(res.status));
      status.textContent = 'Saved ✓';
    } catch (e) {
      status.textContent = 'Error: ' + (e as Error).message;
    } finally {
      btn.disabled = false;
    }
  });
  saveBar.append(name, el('span', { class: 'ab-traffic-label' }, ['%']), traffic, btn, status);
}

// --- Event wiring -----------------------------------------------------------
document.addEventListener('mouseover', (e) => {
  const node = (e.target as Element)?.closest<HTMLElement>(':not(#ab-panel):not(#ab-panel *):not(.ab-save):not(.ab-save *)');
  if (node && node !== selected) setHover(node);
});
document.addEventListener('mouseout', (e) => {
  if ((e.target as Element) === hovered) setHover(null);
});
document.addEventListener('click', (e) => {
  const node = (e.target as Element)?.closest<HTMLElement>(':not(#ab-panel):not(#ab-panel *):not(.ab-save):not(.ab-save *)');
  if (!node) return;
  e.preventDefault(); e.stopPropagation();
  selected?.removeAttribute('data-ab-selected');
  selected = node;
  node.setAttribute('data-ab-selected', '');
  setHover(null);
  renderPanel();
}, true);

renderPanel();
renderSave();

} // end initInlineEditor
