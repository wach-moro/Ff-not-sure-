# LINK AI — Smart Link Manager

A personal Cloudflare Workers URL shortener with a D1 database, dashboard, editable destinations, and best-effort click analytics.

## Important behavior

- Short codes are generated server-side and remain unchanged when a destination is edited.
- Redirect lookup is separate from analytics recording. Click-event inserts run with `ctx.waitUntil()` and failures are swallowed so analytics errors do not block a redirect.
- D1 is the primary source of truth. An optional KV namespace can be enabled as a disaster-recovery fallback if D1 is temporarily unavailable. KV is eventually consistent, so a recently edited destination may briefly be stale in that fallback path.
- No system can guarantee redirects during a complete Cloudflare, D1, and KV outage.
- The generated display URL follows the requested pattern: `https://your-domain/CODE?DESTINATION`. The Worker resolves by `CODE` from D1 and ignores the query string for routing. Treat the query suffix as a display convention, not as the authoritative destination.
- Translator modes are labels only. Paste a real, working Google, Microsoft, or Yandex translation URL as the destination. The app does not invent undocumented provider parameters.

## 1. Create Cloudflare resources

1. Create a D1 database named `link-ai-db`.
2. Run `schema.sql` against that database.
3. Copy the D1 database ID into `wrangler.toml`.
4. In Cloudflare Workers settings, add a secret named `ADMIN_PASSWORD` with a strong password.
5. (Recommended) Create a KV namespace and uncomment the `LINKS_KV` binding in `wrangler.toml`, replacing its ID.

## 2. Deploy

Install Node.js and Wrangler, then run:

```bash
npm install -D wrangler
npx wrangler login
npx wrangler deploy
```

For local development:

```bash
npx wrangler dev
```

If you use GitHub integration, push this folder to a GitHub repository and connect that repository to your Cloudflare Worker. Ensure the build/deploy command is `npx wrangler deploy`.

## 3. Connect your domain

In Cloudflare Dashboard, open Workers & Pages → your Worker → Settings → Domains & Routes, then add your domain or subdomain. The domain must be on Cloudflare DNS.

## 4. Open the dashboard

Visit your deployed domain. Enter the `ADMIN_PASSWORD` secret you set in Worker settings.

## API overview

- `GET /api/links` — list links
- `POST /api/links` — create link; JSON: `{ "title": "...", "kind": "google", "destination_url": "https://..." }`
- `PUT /api/links/CODE` — edit destination without changing code
- `PATCH /api/links/CODE` — enable/disable; JSON: `{ "enabled": false }`
- `DELETE /api/links/CODE` — delete
- `GET /api/analytics` — summary and top links
- `GET /CODE` — redirect

All `/api/*` endpoints require `Authorization: Bearer ADMIN_PASSWORD`.

## Security notes

- Never commit secrets or passwords to GitHub.
- Use HTTPS for the custom domain.
- This starter is intended for one personal admin. It does not include public user registration or multi-tenant billing.
- Consider adding rate limiting, abuse reporting, backups, and privacy/retention controls before making the service public.
