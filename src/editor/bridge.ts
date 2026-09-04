// Bridge: injected into the proxied page. Discovers [data-ab-box] elements,
// reports them to the devtool via postMessage, and applies edits received back.
//
// Protocol (page <-> devtool):
//   page -> devtool:  { type: 'ab:ready' }
//   page -> devtool:  { type: 'ab:boxes', boxes: BoxInfo[] }
//   page -> devtool:  { type: 'ab:select', selector }
//   page -> devtool:  { type: 'ab:preview', change }
//   devtool -> page:  { type: 'ab:get-boxes' }
//   devtool -> page:  { type: 'ab:select', selector }
//   devtool -> page:  { type: 'ab:preview', change }
//   devtool -> page:  { type: 'ab:clear-preview', selector }

export interface BoxInfo {
  selector: string;
  box: string; // data-ab-box value
  tag: string;
  text: string; // trimmed inner text preview
  visible: boolean;
}

interface Change {
  selector: string;
  type: 'text' | 'html' | 'style' | 'attribute' | 'hide';
  property?: string;
  value: string;
}

const BRIDGE_VERSION = 1;

// --- Inject highlight styles ----------------------------------------------
const bridgeStyles = document.createElement('style');
bridgeStyles.textContent = `
  [data-ab-bridge-hover]{outline:2px dashed #6366f1!important;outline-offset:2px!important;cursor:crosshair!important}
  [data-ab-bridge-selected]{outline:2px solid #6366f1!important;outline-offset:2px!important;box-shadow:0 0 0 4px rgba(99,102,241,.15)!important}
`;
document.head.appendChild(bridgeStyles);

function getBoxes(): BoxInfo[] {
  const nodes = document.querySelectorAll('[data-ab-box]');
  return [...nodes].map((n) => {
    const el = n as HTMLElement;
    return {
      selector: selectorFor(el),
      box: el.dataset.abBox ?? '',
      tag: el.tagName.toLowerCase(),
      text: (el.textContent ?? '').trim().slice(0, 80),
      visible: el.offsetParent !== null,
    };
  });
}

function selectorFor(node: Element): string {
  const parts: string[] = [];
  let cur: Element | null = node;
  while (cur && cur.nodeType === 1 && cur !== document.body) {
    let part = cur.tagName.toLowerCase();
    const id = cur.id?.trim();
    if (id) {
      part = `#${CSS.escape(id)}`;
      parts.unshift(part);
      break;
    }
    const htmlCur = cur as HTMLElement;
    if (htmlCur.dataset.abBox) {
      part = `[data-ab-box="${CSS.escape(htmlCur.dataset.abBox)}"]`;
      // If duplicates exist, disambiguate
      if (document.querySelectorAll(part).length > 1) {
        const all = [...document.querySelectorAll(part)];
        const idx = all.indexOf(cur);
        part += `:nth-of-type(${idx + 1})`;
      }
      parts.unshift(part);
      break;
    }
    cur = cur.parentElement;
  }
  return parts.join(' > ') || node.tagName.toLowerCase();
}

// --- Highlight state --------------------------------------------------------
let highlighted: HTMLElement | null = null;
let selected: HTMLElement | null = null;
const HIGHLIGHT_ATTR = 'data-ab-bridge-hover';
const SELECTED_ATTR = 'data-ab-bridge-selected';

function setHighlight(node: HTMLElement | null) {
  if (highlighted && highlighted !== selected) highlighted.removeAttribute(HIGHLIGHT_ATTR);
  highlighted = node;
  if (highlighted && highlighted !== selected) highlighted.setAttribute(HIGHLIGHT_ATTR, '');
}

function setSelected(node: HTMLElement | null) {
  selected?.removeAttribute(SELECTED_ATTR);
  selected = node;
  if (selected) selected.setAttribute(SELECTED_ATTR, '');
}

// --- Apply a change --------------------------------------------------------
function applyChange(c: Change) {
  const node = document.querySelector<HTMLElement>(c.selector);
  if (!node) return;
  switch (c.type) {
    case 'text': node.textContent = c.value; break;
    case 'html': node.innerHTML = c.value; break;
    case 'style': if (c.property) node.style.setProperty(c.property, c.value); break;
    case 'attribute': if (c.property) node.setAttribute(c.property, c.value); break;
    case 'hide': node.style.display = 'none'; break;
  }
}

function clearPreview(selector: string) {
  // Reload page to reset — simplest safe approach for a visual tool.
  // A more sophisticated version would snapshot original values.
  void selector;
}

// --- Message protocol -------------------------------------------------------
function post(msg: Record<string, unknown>) {
  window.parent.postMessage({ ...msg, _abBridge: BRIDGE_VERSION }, '*');
}

window.addEventListener('message', (e) => {
  const data = e.data as Record<string, unknown> & { _abBridge?: number };
  if (!data || data._abBridge !== BRIDGE_VERSION) return;

  switch (data.type) {
    case 'ab:get-boxes':
      post({ type: 'ab:boxes', boxes: getBoxes() });
      break;
    case 'ab:select': {
      const sel = String(data.selector ?? '');
      const node = document.querySelector<HTMLElement>(sel);
      if (node) {
        setSelected(node);
        node.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      break;
    }
    case 'ab:preview':
      applyChange(data.change as Change);
      break;
    case 'ab:clear-preview':
      clearPreview(String(data.selector ?? ''));
      break;
  }
});

// --- Page interaction: hover/click to select --------------------------------
document.addEventListener('mouseover', (e) => {
  const node = (e.target as Element)?.closest('[data-ab-box]') as HTMLElement | null;
  if (node && node !== selected) {
    setHighlight(node);
    post({ type: 'ab:hover', selector: selectorFor(node), box: node.dataset.abBox ?? '' });
  }
});

document.addEventListener('mouseout', (e) => {
  if ((e.target as Element) === highlighted) setHighlight(null);
});

document.addEventListener('click', (e) => {
  const node = (e.target as Element)?.closest('[data-ab-box]') as HTMLElement | null;
  if (!node) return;
  e.preventDefault();
  e.stopPropagation();
  setSelected(node);
  setHighlight(null);
  post({ type: 'ab:select', selector: selectorFor(node), box: node.dataset.abBox ?? '' });
}, true);

// --- Signal ready + send initial boxes -------------------------------------
post({ type: 'ab:ready' });
post({ type: 'ab:boxes', boxes: getBoxes() });

// Re-report boxes when DOM mutates (cheap debounce)
let raf = 0;
const obs = new MutationObserver(() => {
  if (raf) return;
  raf = requestAnimationFrame(() => {
    raf = 0;
    post({ type: 'ab:boxes', boxes: getBoxes() });
  });
});
obs.observe(document.body, { childList: true, subtree: true });
