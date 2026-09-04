// Editor styles, injected as a <style> tag. Scoped under #ab-panel / .ab-save
// and attribute selectors so they survive most host pages. High specificity,
// no CSS variables the host could inherit.

export const EDITOR_CSS = `
[data-ab-hover]{outline:2px dashed #6366f1!important;outline-offset:2px!important;cursor:crosshair!important}
[data-ab-selected]{outline:2px solid #6366f1!important;outline-offset:2px!important}
#ab-panel{position:fixed;top:16px;right:16px;width:320px;max-height:calc(100dvh - 32px);
  overflow:auto;background:#16161a;border:1px solid #2a2a30;border-radius:14px;
  box-shadow:0 12px 40px rgba(0,0,0,.45);color:#e8e8ec;font:13px/1.45 ui-sans-serif,system-ui,sans-serif;
  z-index:2147483600;padding:14px;box-sizing:border-box}
#ab-panel *{box-sizing:border-box;font-family:inherit}
.ab-empty{opacity:.6;padding:8px 2px}
.ab-hdr{display:flex;align-items:center;gap:8px;margin-bottom:10px}
.ab-sel{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
  font:11px/1 ui-monospace,monospace;background:#0e0e11;padding:6px 8px;border-radius:8px}
.ab-x{background:none;border:0;color:#e8e8ec;font-size:16px;cursor:pointer;padding:2px 6px}
.ab-tabs{display:flex;gap:4px;flex-wrap:wrap;margin-bottom:10px}
.ab-tab{flex:1;min-width:0;padding:6px 4px;border:1px solid #2a2a30;background:#0e0e11;
  color:#e8e8ec;border-radius:8px;cursor:pointer;font-size:11px;text-transform:capitalize}
.ab-tab.active{background:#6366f1;border-color:#6366f1}
.ab-input{width:100%;margin-bottom:8px;padding:8px 10px;border-radius:8px;
  border:1px solid #2a2a30;background:#0e0e11;color:#e8e8ec;font:12px ui-monospace,monospace}
.ab-input:focus{outline:none;border-color:#6366f1}
textarea.ab-input{resize:vertical;min-height:70px}
.ab-note{padding:8px;background:#0e0e11;border-radius:8px;opacity:.8}
.ab-save{position:fixed;left:16px;bottom:16px;display:flex;gap:6px;align-items:center;
  background:#16161a;border:1px solid #2a2a30;border-radius:12px;padding:8px;z-index:2147483600;
  box-shadow:0 12px 40px rgba(0,0,0,.45);font:13px ui-sans-serif,system-ui,sans-serif;color:#e8e8ec}
.ab-save input{padding:7px 9px;border-radius:8px;border:1px solid #2a2a30;background:#0e0e11;color:#e8e8ec;font:12px ui-monospace,monospace}
.ab-save-name{width:160px}
.ab-save-traffic{width:56px}
.ab-traffic-label{opacity:.6;font-size:12px}
.ab-save-btn{padding:8px 14px;border:0;border-radius:8px;background:#6366f1;color:#fff;font-weight:600;cursor:pointer}
.ab-save-btn:disabled{opacity:.6;cursor:default}
.ab-save-status{font-size:12px;opacity:.8;min-width:60px}
`;
