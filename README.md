# ab · visual

Visual A/B testing for any web page. **One magic:** click any element on a live page, edit it, save it as a variant, serve it to a % of users. Vanilla TypeScript, no frontend framework.

## Run

```bash
npm install
npm run build      # compiles server (dist/) and editor bundle (public/dist/)
npm start          # http://localhost:4310
# or, with live reload on the server:
npm run dev
```

## How it works

1. Open `http://localhost:4310` and paste a page URL (e.g. `https://example.com`).
2. Add `&edit=1` to the URL to enter the **visual editor**:
   - Hover any element → it highlights.
   - Click → it's selected and a side panel opens.
   - Edit its text / HTML / a style property / an attribute, or hide it. Changes preview live.
   - Name it, set a traffic %, and **Save variant**. Variants persist to `data/variants.json`.
3. Visit the page *without* `&edit=1` (or via `/serve?url=…`) to see the **split**:
   - New users are randomly assigned a variant by weight and get a sticky cookie.
   - Returning users keep their assigned variant.

## Endpoints

| Method | Path | Purpose |
| ------ | ---- | ------- |
| GET | `/?url=…[&edit=1]` | Proxy the page; inject editor (edit) or the assigned variant (serve). |
| GET | `/serve?url=…` | Split-serve: assigns a variant by cookie, then proxies with it applied. |
| GET | `/api/variants?url=…` | List variants for a URL. |
| POST | `/api/variants` | Create a variant `{ url, name, traffic, changes }`. |
| DELETE | `/api/variants/:id?url=…` | Delete a variant. |

## Notes

- The proxy rewrites same-origin links so navigation stays inside it; cross-origin links are left alone.
- CSP / `x-frame-options` headers from the target are stripped so injection always works.
- This is a single-operator tool — no auth, no analytics. Swap `src/store.ts` for a real DB to go multi-user.
