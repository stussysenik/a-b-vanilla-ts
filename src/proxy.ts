// Proxy + HTML injection. Fetches a target page and stitches in our script:
//  - edit mode  -> visual editor (hover, click, change, save)
//  - serve mode -> variant applicator (apply a saved variant's DOM changes)
//
// We rewrite <base>, absolute-origin links, and the host so the page keeps
// working under our origin and navigation stays inside the proxy.

import type { Variant } from './types.js';

export interface ProxyOptions {
  targetUrl: string;
  /** Editor or serve. */
  mode: 'edit' | 'serve';
  /** Variant to apply in serve mode (null = control, no injection). */
  variant: Variant | null;
  /** Our origin, used to prefix proxied navigation links. */
  selfOrigin: string;
  /** Open the Nuxt-style devtool panel instead of the inline editor. */
  devtool?: boolean;
}

const STRIP_HEADERS = new Set([
  'content-security-policy',
  'content-security-policy-report-only',
  'x-frame-options',
  'content-encoding',
  'transfer-encoding',
]);

function escapeJs(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
}

/**
 * Browser-side applicator. Kept as a string (not compiled as server code) so it
 * ships to the page untouched. It reads window.__AB_VARIANT__.changes and
 * applies them once the DOM is ready.
 */
const APPLICATOR_JS = `(function(){var c=window.__AB_VARIANT__.changes;function r(){c.forEach(function(x){var e=document.querySelector(x.selector);if(e)switch(x.type){case"text":e.textContent=x.value;break;case"html":e.innerHTML=x.value;break;case"style":x.property&&e.style.setProperty(x.property,x.value);break;case"attribute":x.property&&e.setAttribute(x.property,x.value);break;case"hide":e.style.display="none"}})}"loading"===document.readyState?document.addEventListener("DOMContentLoaded",r):r()})()`;

/** Build the tiny applicator that runs a variant's changes on the page. */
function applicatorScript(variant: Variant): string {
  const payload = JSON.stringify(variant.changes);
  return `<script>window.__AB_VARIANT__={id:${JSON.stringify(variant.id)},name:${JSON.stringify(variant.name)},changes:${payload}};${APPLICATOR_JS}</script>`;
}

interface EditorConfig {
  targetUrl: string;
  variants: Variant[];
  apiBase: string;
  devtool?: boolean;
}

/** Editor bootstrap: passes config then loads the compiled editor bundle. */
function editorScript(selfOrigin: string, targetUrl: string, variants: Variant[], devtool?: boolean): string {
  const config: EditorConfig = { targetUrl, variants, apiBase: selfOrigin, devtool: !!devtool };
  const cfgJson = escapeJs(JSON.stringify(config));
  if (devtool) {
    // Pass config + target page URL to the devtool iframe so it can render independently.
    const params = new URLSearchParams({
      cfg: JSON.stringify(config),
      target: targetUrl,
    });
    // Make room for the devtool: shift the page content left so it's not hidden.
    const spacer = `<style>body{padding-right:420px!important;box-sizing:border-box!important}</style>`;
    return `<script>window.__AB_CONFIG__=${cfgJson};</script>${spacer}`
      + `<iframe id="ab-devtool" src="${selfOrigin}/devtool.html?${params.toString()}`
      + `" style="position:fixed;top:0;right:0;width:420px;height:100%;border:0;border-left:1px solid #2a2a30;z-index:2147483600"></iframe>`;
  }
  return `<script>window.__AB_CONFIG__=${cfgJson};</script>`
    + `<script type="module" src="${selfOrigin}/dist/main.js"></script>`;
}

export async function proxyPage(opts: ProxyOptions): Promise<{ status: number; html: string }> {
  const res = await fetch(opts.targetUrl, {
    headers: { accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8' },
    redirect: 'follow',
  });

  const contentType = res.headers.get('content-type') ?? '';
  if (!/html/i.test(contentType)) {
    return { status: res.status, html: `<pre>Non-HTML target (${contentType}). The visual editor needs an HTML page.\n\n<a href="${opts.targetUrl}">Open directly</a></pre>` };
  }

  let html = await res.text();

  // Rewrite same-origin links (root-relative or absolute) so navigation stays
  // inside the proxy. Cross-origin links are left untouched.
  try {
    const target = new URL(opts.targetUrl);
    html = html.replace(
      /(href|action)=["']([^"']*)["']/g,
      (orig, attr: string, url: string) => {
        try {
          const abs = new URL(url, target.origin);
          if (abs.origin === target.origin) {
            return `${attr}="${opts.selfOrigin}/?url=${encodeURIComponent(abs.href)}"`;
          }
        } catch {
          /* leave malformed URLs as-is */
        }
        return orig;
      },
    );
  } catch {
    /* targetUrl malformed — skip rewriting */
  }

  let variants: Variant[] = [];
  if (opts.mode === 'edit') {
    variants = opts.variant ? [opts.variant] : await import('./store.js').then((m) => m.listVariants(opts.targetUrl));
  }
  const stitched = injectIntoHtml(html, opts.targetUrl, {
    mode: opts.mode,
    selfOrigin: opts.selfOrigin,
    variant: opts.variant,
    devtool: opts.devtool,
    variants,
  });

  return { status: res.status, html: stitched };
}

/**
 * Pure HTML injection shared by the remote proxy and the local showcase
 * route. Decides what script(s) to stitch in and where, then returns the
 * modified HTML string. No network, no link rewriting — caller owns that.
 */
export function injectIntoHtml(
  html: string,
  targetUrl: string,
  opts: { mode: 'edit' | 'serve'; selfOrigin: string; variant: Variant | null; devtool?: boolean; variants?: Variant[] },
): string {
  const bodyClose = html.indexOf('</body>');
  const insertAt = bodyClose >= 0 ? bodyClose : html.length;

  let injection = '';
  if (opts.mode === 'edit') {
    const variants = opts.variants ?? (opts.variant ? [opts.variant] : []);
    // Bridge is always injected in edit mode so the devtool can talk to the page.
    injection = `<script type="module" src="${opts.selfOrigin}/dist/bridge.js"></script>`
      + editorScript(opts.selfOrigin, targetUrl, variants, opts.devtool);
  } else if (opts.variant) {
    injection = applicatorScript(opts.variant);
  }

  return html.slice(0, insertAt) + injection + html.slice(insertAt);
}
