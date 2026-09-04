// Devtool panel client. Runs inside the devtool iframe.
// Communicates with the bridge in the parent page via postMessage.
// Renders box list, inspector with live edit, and variant save.

interface BoxInfo {
  selector: string;
  box: string;
  tag: string;
  text: string;
  visible: boolean;
}

interface Change {
  selector: string;
  type: 'text' | 'html' | 'style' | 'attribute' | 'hide';
  property?: string;
  value: string;
}

interface Variant {
  id: string;
  name: string;
  traffic: number;
  changes: Change[];
  createdAt: number;
}

const BRIDGE_VERSION = 1;

// Config is passed via URL query param from the proxy-injected iframe src.
const params = new URLSearchParams(location.search);
const cfg = JSON.parse(params.get('cfg') ?? '{}') as { targetUrl: string; apiBase: string; variants: Variant[] };

// --- DOM refs --------------------------------------------------------------
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;
const statusEl = $('#status') as HTMLDivElement;
const statusText = $('#status-text') as HTMLSpanElement;
const panelBoxes = $('#panel-boxes') as HTMLDivElement;
const panelVariants = $('#panel-variants') as HTMLDivElement;
const inspector = $('#inspector') as HTMLDivElement;
const saveBar = $('#save-bar') as HTMLDivElement;
const variantName = $('#variant-name') as HTMLInputElement;
const variantTraffic = $('#variant-traffic') as HTMLInputElement;
const btnSave = $('#btn-save') as HTMLButtonElement;
const btnRefresh = $('#btn-refresh') as HTMLButtonElement;
const btnDemo = $('#btn-demo') as HTMLButtonElement;

// --- State -----------------------------------------------------------------
let boxes: BoxInfo[] = [];
let selectedBox: BoxInfo | null = null;
let currentTab: 'boxes' | 'variants' = 'boxes';
const stagedChanges = new Map<string, Change>();
let connected = false;

// --- Communication ---------------------------------------------------------
function postToPage(msg: Record<string, unknown>) {
  window.parent.postMessage({ ...msg, _abBridge: BRIDGE_VERSION }, '*');
}

window.addEventListener('message', (e) => {
  const data = e.data as Record<string, unknown> & { _abBridge?: number };
  if (!data || data._abBridge !== BRIDGE_VERSION) return;

  switch (data.type) {
    case 'ab:ready':
      connected = true;
      updateStatus();
      postToPage({ type: 'ab:get-boxes' });
      break;
    case 'ab:boxes':
      boxes = (data.boxes as BoxInfo[]) || [];
      renderBoxes();
      break;
    case 'ab:select':
    case 'ab:hover': {
      const sel = String(data.selector ?? '');
      const box = boxes.find((b) => b.selector === sel);
      if (box) selectBox(box, false); // don't echo back to page
      break;
    }
  }
});

// --- Status ----------------------------------------------------------------
function updateStatus() {
  statusEl.classList.toggle('connected', connected);
  statusEl.classList.toggle('error', !connected);
  statusText.textContent = connected ? 'live' : 'connecting…';
}

// --- Tab switching ---------------------------------------------------------
document.querySelectorAll<HTMLElement>('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
    tab.classList.add('active');
    currentTab = tab.dataset.tab as 'boxes' | 'variants';
    panelBoxes.style.display = currentTab === 'boxes' ? '' : 'none';
    panelVariants.style.display = currentTab === 'variants' ? '' : 'none';
    if (currentTab === 'variants') renderVariants();
  });
});

// --- Render box list -------------------------------------------------------
function renderBoxes() {
  if (!boxes.length) {
    panelBoxes.innerHTML = `<div class="empty-state"><div class="icon">⊘</div><p>No boxes found. Add data-ab-box attributes to your page, or load the demo.</p></div>`;
    return;
  }
  panelBoxes.replaceChildren(
    ...boxes.map((box) => {
      const item = document.createElement('div');
      item.className = 'box-item' + (selectedBox?.selector === box.selector ? ' selected' : '');
      item.dataset.selector = box.selector;
      item.innerHTML = `<span class="tag">&lt;${box.tag}&gt;</span><span class="name">${escapeHtml(box.box)}</span><span class="badge">${box.visible ? 'visible' : 'hidden'}</span>`;
      item.addEventListener('click', () => selectBox(box, true));
      item.addEventListener('mouseenter', () => postToPage({ type: 'ab:select', selector: box.selector }));
      return item;
    }),
  );
}

function selectBox(box: BoxInfo, notifyPage: boolean) {
  selectedBox = box;
  document.querySelectorAll('.box-item').forEach((el) => {
    el.classList.toggle('selected', (el as HTMLElement).dataset.selector === box.selector);
  });
  renderInspector();
  saveBar.style.display = '';
  if (notifyPage) postToPage({ type: 'ab:select', selector: box.selector });
}

// --- Render inspector ------------------------------------------------------
function renderInspector() {
  if (!selectedBox) {
    inspector.innerHTML = `<div class="inspector-empty"><div class="icon">⬡</div><p>Select a box from the sidebar to inspect and edit it.</p></div>`;
    return;
  }

  const sel = selectedBox.selector;
  const existing = stagedChanges.get(sel);
  const type: Change['type'] = existing?.type ?? 'text';
  const types: Change['type'][] = ['text', 'html', 'style', 'attribute', 'hide'];

  // Compute live values from the page via the bridge's get-boxes data
  const liveText = selectedBox.text;
  const typePills = types.map((t) =>
    `<span class="type-pill${t === type ? ' active' : ''}" data-type="${t}">${t}</span>`
  ).join('');

  let inputsHtml = '';
  if (type === 'text') {
    inputsHtml = `<textarea id="inp-value" rows="3" placeholder="Text content">${escapeHtml(existing?.value ?? liveText)}</textarea>`;
  } else if (type === 'html') {
    inputsHtml = `<textarea id="inp-value" rows="5" placeholder="HTML content">${escapeHtml(existing?.value ?? '')}</textarea>`;
  } else if (type === 'style') {
    inputsHtml = `<div class="field-row"><div class="field"><label>Property</label><input type="text" id="inp-prop" value="${escapeHtml(existing?.property ?? 'color')}" placeholder="color"/></div>
    <div class="field" style="flex:2"><label>Value</label><input type="text" id="inp-value" value="${escapeHtml(existing?.value ?? '')}" placeholder="#ff5500"/></div></div>`;
  } else if (type === 'attribute') {
    inputsHtml = `<div class="field-row"><div class="field"><label>Attribute</label><input type="text" id="inp-prop" value="${escapeHtml(existing?.property ?? '')}" placeholder="href"/></div>
    <div class="field" style="flex:2"><label>Value</label><input type="text" id="inp-value" value="${escapeHtml(existing?.value ?? '')}"/></div></div>`;
  } else {
    inputsHtml = `<p style="font-size:12px;color:var(--muted);padding:8px;background:var(--bg);border-radius:8px">This element will be <strong>hidden</strong> when the variant is served.</p>`;
  }

  inspector.innerHTML = `
    <div class="el-card">
      <div class="sel">${escapeHtml(sel)}</div>
      <div class="meta">
        <span>&lt;${selectedBox.tag}&gt;</span>
        <span>box: ${escapeHtml(selectedBox.box)}</span>
        <span>${selectedBox.visible ? '● visible' : '○ hidden'}</span>
      </div>
    </div>
    <div class="type-pills">${typePills}</div>
    <div class="field">
      <label>Edit</label>
      ${inputsHtml}
    </div>
  `;

  // Wire type pills
  inspector.querySelectorAll<HTMLElement>('.type-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      const t = pill.dataset.type as Change['type'];
      stageChange({ selector: sel, type: t, property: existing?.property, value: existing?.value ?? '' });
    });
  });

  // Wire inputs
  const valEl = document.querySelector<HTMLElement>('#inp-value');
  const propEl = document.querySelector<HTMLElement>('#inp-prop');
  const sync = () => {
    const change: Change = {
      selector: sel,
      type,
      property: propEl ? (propEl as HTMLInputElement).value : undefined,
      value: valEl ? (valEl as HTMLInputElement).value : 'none',
    };
    if (type === 'hide') { change.value = 'none'; }
    stageChange(change);
  };
  valEl?.addEventListener('input', sync);
  propEl?.addEventListener('input', sync);
}

function stageChange(c: Change) {
  stagedChanges.set(c.selector, c);
  postToPage({ type: 'ab:preview', change: c });
  renderSaveHint();
}

function renderSaveHint() {
  // subtle indicator that changes are staged
  if (stagedChanges.size > 0) {
    btnSave.textContent = `Save variant (${stagedChanges.size})`;
  } else {
    btnSave.textContent = 'Save variant';
  }
}

// --- Save variant ----------------------------------------------------------
btnSave.addEventListener('click', async () => {
  if (!stagedChanges.size) return;
  btnSave.disabled = true;
  btnSave.textContent = 'Saving…';
  try {
    const res = await fetch(`${cfg.apiBase}/api/variants`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        url: cfg.targetUrl,
        name: variantName.value || `Variant ${new Date().toLocaleTimeString()}`,
        traffic: Number(variantTraffic.value) || 0,
        changes: [...stagedChanges.values()],
      }),
    });
    if (!res.ok) throw new Error(String(res.status));
    btnSave.textContent = 'Saved ✓';
    stagedChanges.clear();
    renderSaveHint();
    // Refresh variant list if on that tab
    if (currentTab === 'variants') renderVariants();
  } catch (e) {
    btnSave.textContent = 'Error: ' + (e as Error).message;
  } finally {
    setTimeout(() => { btnSave.disabled = false; renderSaveHint(); }, 1500);
  }
});

// --- Variants list ---------------------------------------------------------
function renderVariants() {
  const variants = cfg.variants || [];
  if (!variants.length) {
    panelVariants.innerHTML = `<div class="empty-state"><div class="icon">⊘</div><p>No variants yet. Edit a box and save one.</p></div>`;
    return;
  }
  panelVariants.replaceChildren(
    ...variants.map((v) => {
      const item = document.createElement('div');
      item.className = 'variant-item';
      item.innerHTML = `
        <div class="v-header">
          <span class="v-name">${escapeHtml(v.name)}</span>
          <span class="v-traffic">${v.traffic}%</span>
        </div>
        <div class="v-changes">${v.changes.length} change${v.changes.length > 1 ? 's' : ''}</div>
      `;
      return item;
    }),
  );
}

// --- Toolbar buttons -------------------------------------------------------
btnRefresh.addEventListener('click', () => {
  postToPage({ type: 'ab:get-boxes' });
});

btnDemo.addEventListener('click', () => {
  const demoUrl = `${cfg.apiBase}/demo.html`;
  window.parent.location.href = `${cfg.apiBase}/?url=${encodeURIComponent(demoUrl)}&edit=1&devtool=1`;
});

// --- Resize sidebar --------------------------------------------------------
const resize = $('#resize') as HTMLDivElement;
const sidebar = $('.sidebar') as HTMLDivElement;
let startX = 0;
let startW = 0;
resize.addEventListener('mousedown', (e) => {
  startX = e.clientX;
  startW = sidebar.offsetWidth;
  document.addEventListener('mousemove', onResize);
  document.addEventListener('mouseup', () => document.removeEventListener('mousemove', onResize), { once: true });
});
function onResize(e: MouseEvent) {
  const w = Math.max(180, Math.min(480, startW + (e.clientX - startX)));
  sidebar.style.width = w + 'px';
}

// --- Helpers ---------------------------------------------------------------
function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// --- Init ------------------------------------------------------------------
variantName.value = `Variant ${new Date().toLocaleTimeString()}`;
updateStatus();

// Request boxes in case the page is already loaded
postToPage({ type: 'ab:get-boxes' });
