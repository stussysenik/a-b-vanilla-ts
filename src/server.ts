// Express server. Four jobs:
//   1. Showcase demos (Wikipedia / HN / B2B) with edit + serve injection
//   2. Proxy + inject (edit or serve) at GET /?url=  (remote pages)
//   3. Variant CRUD at /api/variants
//   4. Serve the compiled editor bundle from /public

import express, { type Request, type Response } from 'express';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { sep } from 'node:path';
import { createVariant, deleteVariant, listVariants, pickVariant } from './store.js';
import { injectIntoHtml, proxyPage } from './proxy.js';
import { EMBEDDED } from './_embedded.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = join(__dirname, '..', 'public');
const PORT = Number(process.env.PORT ?? 4310);

/**
 * Read a file from /public. In the compiled single binary, __dirname points at
 * Bun's virtual filesystem and the real public/ dir doesn't exist — so we read
 * from the embedded copy baked in at build time. In dev (tsx/node dist) we fall
 * back to disk so edits to public/ show up without a rebuild.
 */
async function readPublic(relPath: string): Promise<string> {
  if (EMBEDDED[relPath] !== undefined) return EMBEDDED[relPath];
  return readFile(join(PUBLIC_DIR, relPath.replace(/\//g, sep)), 'utf8');
}

// Self-contained showcase pages. Served from disk in dev; embedded into the
// single-binary build via scripts/embed.mjs (see "build" npm script).
const SHOWCASE: Record<string, { file: string; tagline: string; use: string }> = {
  wikipedia: {
    file: 'wikipedia.html',
    tagline: 'Content & long-form',
    use: 'Headline, CTA, and layout tests on content sites',
  },
  hackernews: {
    file: 'hackernews.html',
    tagline: 'Feeds & community',
    use: 'Test title copy, ranking UI, and engagement prompts',
  },
  dashboard: {
    file: 'dashboard.html',
    tagline: 'B2B SaaS',
    use: 'Experiment on pricing, onboarding, and dashboard copy',
  },
};

const app = express();
app.use(express.json({ limit: '1mb' }));

// Static assets: prefer the embedded copy (works in the single binary), fall
// back to disk in dev so editor-bundle edits show without a rebuild.
const MIME: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.map': 'application/json', '.svg': 'image/svg+xml' };
app.use(async (req: Request, res: Response, next: () => void) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  const rel = decodeURIComponent(req.path.replace(/^\/+/, ''));
  const embedded = EMBEDDED[rel];
  if (embedded !== undefined) {
    const ext = rel.slice(rel.lastIndexOf('.'));
    res.type(MIME[ext] ?? 'application/octet-stream');
    return res.send(embedded);
  }
  // disk fallback (dev only)
  try {
    await readFile(join(PUBLIC_DIR, rel.replace(/\//g, sep)));
    res.sendFile(rel.replace(/\//g, sep), { root: PUBLIC_DIR });
  } catch {
    next();
  }
});

function selfOrigin(req: Request): string {
  const proto = req.headers['x-forwarded-proto'] ?? req.protocol;
  return `${proto}://${req.headers.host ?? 'localhost:' + PORT}`;
}

// --- Showcase index + per-demo routes --------------------------------------
// A showcase page is addressed by a stable slug. We key its variants under a
// fake "ab:showcase:<slug>" URL so the CRUD API works unchanged.
function showcaseUrl(slug: string): string {
  return `ab:showcase:${slug}`;
}

app.get('/showcase/:slug', async (req: Request, res: Response) => {
  const meta = SHOWCASE[req.params.slug];
  if (!meta) return res.status(404).type('html').send(`<pre>Unknown demo. <a href="/">Back</a></pre>`);

  const edit = req.query.edit === '1' || req.query.edit === 'true';
  const devtool = req.query.devtool === '1' || req.query.devtool === 'true';
  const url = showcaseUrl(req.params.slug);

  try {
    const fileHtml = await readPublic(join('showcase', meta.file));
    if (edit) {
      const variants = await listVariants(url);
      const html = injectIntoHtml(fileHtml, url, { mode: 'edit', selfOrigin: selfOrigin(req), variant: null, devtool, variants });
      return res.type('html').send(html);
    }
    // serve mode: assign a variant by cookie, then inject it
    const variants = await listVariants(url);
    const cookieName = `ab_${hashUrl(url)}`;
    const existing = req.cookies?.[cookieName];
    let variant = variants.find((v) => v.id === existing) ?? null;
    if (!variant && variants.length) {
      variant = pickVariant(variants, Math.random() * 100);
      if (variant) res.cookie(cookieName, variant.id, { maxAge: 86400000, httpOnly: true });
    }
    const html = injectIntoHtml(fileHtml, url, { mode: 'serve', selfOrigin: selfOrigin(req), variant });
    res.type('html').send(html);
  } catch (err) {
    res.status(500).type('html').send(`<pre>${(err as Error).message}\n\n<a href="/">Back</a></pre>`);
  }
});

// --- Landing page: showcase index + URL input ------------------------------
app.get('/', (req: Request, res: Response) => {
  if (req.query.url) {
    const url = String(req.query.url);
    const edit = req.query.edit === '1' || req.query.edit === 'true';
    const devtool = req.query.devtool === '1' || req.query.devtool === 'true';
    proxyPage({ targetUrl: url, mode: edit ? 'edit' : 'serve', variant: null, selfOrigin: selfOrigin(req), devtool: edit && devtool })
      .then(({ html }) => res.type('html').send(html))
      .catch((err: unknown) => {
        res.status(502).type('html').send(`<pre>Proxy error: ${(err as Error).message}\n\n<a href="/?url=${encodeURIComponent(url)}&edit=1">Open in editor</a></pre>`);
      });
    return;
  }
  res.type('html').send(LANDING_HTML);
});

// --- Variant CRUD -----------------------------------------------------------
app.get('/api/variants', async (req: Request, res: Response) => {
  const url = String(req.query.url ?? '');
  if (!url) return res.json([]);
  res.json(await listVariants(url));
});

app.post('/api/variants', async (req: Request, res: Response) => {
  const { url, name, traffic, changes } = req.body ?? {};
  if (typeof url !== 'string' || typeof name !== 'string' || typeof traffic !== 'number' || !Array.isArray(changes)) {
    return res.status(400).json({ error: 'body must include url, name, traffic (number), changes (array)' });
  }
  const variant = await createVariant(url, { name, traffic, changes });
  res.status(201).json(variant);
});

app.delete('/api/variants/:id', async (req: Request, res: Response) => {
  const url = String(req.query.url ?? '');
  const ok = await deleteVariant(url, req.params.id);
  res.status(ok ? 204 : 404).end();
});

// --- Serve endpoint: assign a variant by cookie, then proxy ----------------
app.get('/serve', async (req: Request, res: Response) => {
  const url = String(req.query.url ?? '');
  if (!url) return res.status(400).json({ error: 'url required' });

  const variants = await listVariants(url);
  const cookieName = `ab_${hashUrl(url)}`;
  const existing = req.cookies?.[cookieName];

  let variant = variants.find((v) => v.id === existing) ?? null;
  if (!variant && variants.length) {
    const roll = Math.random() * 100;
    variant = pickVariant(variants, roll);
    if (variant) res.cookie(cookieName, variant.id, { maxAge: 86400000, httpOnly: true });
  }

  const { html } = await proxyPage({ targetUrl: url, mode: 'serve', variant, selfOrigin: selfOrigin(req) });
  res.type('html').send(html);
});

function hashUrl(url: string): string {
  let h = 0;
  for (let i = 0; i < url.length; i++) h = (Math.imul(31, h) + url.charCodeAt(i)) | 0;
  return Math.abs(h).toString(36);
}

// Minimal cookie parser (no dep).
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      cookies?: Record<string, string>;
    }
  }
}
app.use((req, _res, next) => {
  const header = req.headers.cookie;
  if (req.cookies || !header) {
    if (!req.cookies) req.cookies = {};
    return next();
  }
  const out: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > -1) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  req.cookies = out;
  next();
});

app.listen(PORT, () => {
  console.log(`ab-vanilla listening on http://localhost:${PORT}`);
});

const SHOWCASE_CARDS = Object.entries(SHOWCASE)
  .map(([slug, m]) => {
    const url = `/showcase/${slug}?edit=1&devtool=1`;
    return `<a class="card" href="${url}">
      <div class="badge">${m.tagline}</div>
      <h3>${slug === 'hackernews' ? 'Hacker News' : slug[0].toUpperCase() + slug.slice(1)}</h3>
      <p>${m.use}</p>
      <div class="open">Open in editor →</div>
    </a>`;
  })
  .join('');

const LANDING_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>ab · visual A/B</title>
<style>:root{color-scheme:light dark;font-family:ui-sans-serif,system-ui,sans-serif;--accent:#6366f1;--accent-soft:#eef2ff;--card:#16161a;--line:#2a2a30;--field:#0e0e11;--sub:#9aa0aa}
body{margin:0;min-height:100dvh;background:#0b0b0c;color:#e8e8ec}
.wrap{max-width:920px;margin:0 auto;padding:48px 24px}
.head{display:flex;align-items:baseline;gap:14px;flex-wrap:wrap;margin:0 0 6px}
h1{font-size:26px;margin:0;letter-spacing:-.02em}
.tag{font-size:12px;color:var(--accent);border:1px solid var(--accent);border-radius:50px;padding:2px 10px;letter-spacing:.04em;text-transform:uppercase}
.sub{color:var(--sub);font-size:15px;max-width:60ch;margin:0 0 36px;line-height:1.55}
.demos{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:16px;margin-bottom:40px}
.card{display:block;padding:22px;border-radius:16px;background:var(--card);border:1px solid var(--line);text-decoration:none;color:inherit;transition:border-color .15s,transform .15s}
.card:hover{border-color:var(--accent);transform:translateY(-2px)}
.card .badge{display:inline-block;font-size:11px;font-weight:600;color:var(--accent);text-transform:uppercase;letter-spacing:.06em;margin-bottom:12px}
.card h3{font-size:20px;font-weight:700;margin:0 0 6px;letter-spacing:-.01em}
.card p{color:var(--sub);font-size:13.5px;margin:0 0 16px;line-height:1.5}
.card .open{color:var(--accent);font-size:13.5px;font-weight:600}
.try{margin-top:8px}
.try h2{font-size:15px;font-weight:600;color:var(--sub);text-transform:uppercase;letter-spacing:.06em;margin:0 0 12px}
.form{display:flex;gap:8px}
.form input{flex:1;padding:12px 14px;border-radius:10px;border:1px solid var(--line);background:var(--field);color:inherit;font-size:15px}
.form button{padding:12px 18px;border-radius:10px;border:0;background:var(--accent);color:#fff;font-weight:600;cursor:pointer;font-size:15px}
.form button:hover{opacity:.9}
.hint{display:block;font-size:12.5px;color:var(--sub);margin-top:12px;line-height:1.5}
code{background:var(--field);border:1px solid var(--line);border-radius:6px;padding:1px 6px;font-size:12px}
</style>
</head><body><div class="wrap">
<div class="head"><h1>ab · visual A/B</h1><span class="tag">local</span></div>
<p class="sub">Click any element on a live page, edit its text or style, save it as a variant, and serve it to a % of visitors — no code changes, no deploy. Pick a demo to start.</p>
<div class="demos">${SHOWCASE_CARDS}</div>
<div class="try">
<h2>Or open any URL</h2>
<form class="form" action="/" method="get">
<input name="url" type="url" placeholder="https://example.com" required/>
<button type="submit">Open</button>
</form>
<span class="hint">Add <code>&amp;edit=1</code> to enter the visual editor. Add <code>&amp;devtool=1</code> for the side-panel editor. In <b>serve</b> mode visitors are bucketed by a sticky cookie and get a variant by weight.</span>
</div>
</div></body></html>`;
