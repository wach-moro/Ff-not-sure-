const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}
function validUrl(value) {
  try {
    const u = new URL(value);
    return ["http:", "https:"].includes(u.protocol);
  } catch { return false; }
}
function randomCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(7));
  return [...bytes].map(b => alphabet[b % alphabet.length]).join("");
}
function authorized(request, env) {
  const token = request.headers.get("authorization") || "";
  return Boolean(env.ADMIN_PASSWORD) && token === `Bearer ${env.ADMIN_PASSWORD}`;
}
// Deterministic "display-only" code derived from the real short code.
// Same input always gives the same output, so app.js and the Worker always match.
function altCode(code) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let h = 0;
  for (const ch of code) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  let out = "";
  for (let i = 0; i < 7; i++) {
    h = (Math.imul(h, 1103515245) + 12345) >>> 0;
    out += alphabet[h % alphabet.length];
  }
  return out;
}
function wrapForKind(kind, code) {
  const alt = altCode(code);
  if (kind === "google") return `https://translate.google.com/translate?u=${alt}`;
  if (kind === "microsoft") return `https://www.bing.com/translator?a=${alt}`;
  if (kind === "yandex") return `https://translate.yandex.com/translate?url=${alt}`;
  return "";
}
function publicLink(request, code, kind) {
  const origin = new URL(request.url).origin;
  const wrap = wrapForKind(kind, code);
  // Display-only format: no real destination or UTM data ever appears here.
  return wrap ? `${origin}/${code}?${wrap}` : `${origin}/${code}`;
}
async function cacheLink(env, row) {
  if (!env.LINKS_KV) return;
  try {
    await env.LINKS_KV.put(row.code, JSON.stringify({
      code: row.code, destination_url: row.destination_url, enabled: row.enabled
    }));
  } catch (_) { /* cache is optional; D1 remains authoritative */ }
}
async function api(request, env, ctx, url) {
  if (!authorized(request, env)) return json({ error: "Unauthorized. Check ADMIN_PASSWORD." }, 401);

  if (request.method === "GET" && url.pathname === "/api/links") {
    const result = await env.DB.prepare(`
      SELECT l.*,
        (SELECT COUNT(*) FROM click_events c WHERE c.code = l.code) AS clicks
      FROM links l ORDER BY l.created_at DESC
    `).all();
    return json(result.results || []);
  }

  if (request.method === "POST" && url.pathname === "/api/links") {
    const body = await request.json();
    const destination = String(body.destination_url || "").trim();
    const kind = String(body.kind || "simple");
    const title = String(body.title || "").trim().slice(0, 120);
    if (!validUrl(destination)) return json({ error: "Destination must be a valid http:// or https:// URL." }, 400);
    if (!["simple", "google", "microsoft", "yandex"].includes(kind)) return json({ error: "Invalid link type." }, 400);

    let code;
    for (let attempt = 0; attempt < 6; attempt++) {
      const candidate = randomCode();
      try {
        await env.DB.prepare(
          "INSERT INTO links (code,title,kind,destination_url) VALUES (?,?,?,?)"
        ).bind(candidate, title, kind, destination).run();
        code = candidate;
        break;
      } catch (error) {
        if (attempt === 5) throw error;
      }
    }
    const row = { code, title, kind, destination_url: destination, enabled: 1 };
    ctx.waitUntil(cacheLink(env, row));
    return json({ ...row, short_url: publicLink(request, code, kind) }, 201);
  }

  const match = url.pathname.match(/^\/api\/links\/([A-Z0-9]+)$/);
  if (match && request.method === "PUT") {
    const body = await request.json();
    const destination = String(body.destination_url || "").trim();
    const kind = String(body.kind || "simple");
    const title = String(body.title || "").trim().slice(0, 120);
    if (!validUrl(destination)) return json({ error: "Destination must be a valid http:// or https:// URL." }, 400);
    if (!["simple", "google", "microsoft", "yandex"].includes(kind)) return json({ error: "Invalid link type." }, 400);
    const result = await env.DB.prepare(
      "UPDATE links SET title=?, kind=?, destination_url=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE code=?"
    ).bind(title, kind, destination, match[1]).run();
    if (!result.meta.changes) return json({ error: "Link not found." }, 404);
    ctx.waitUntil(cacheLink(env, { code: match[1], destination_url: destination, enabled: 1 }));
    return json({ ok: true, code: match[1], short_url: publicLink(request, match[1], kind) });
  }

  if (match && request.method === "PATCH") {
    const body = await request.json();
    const enabled = body.enabled ? 1 : 0;
    const result = await env.DB.prepare("UPDATE links SET enabled=? WHERE code=?").bind(enabled, match[1]).run();
    if (!result.meta.changes) return json({ error: "Link not found." }, 404);
    // Update KV cache if configured.
    const current = await env.DB.prepare("SELECT code,destination_url,enabled FROM links WHERE code=?").bind(match[1]).first();
    if (current) ctx.waitUntil(cacheLink(env, current));
    return json({ ok: true });
  }

  if (match && request.method === "DELETE") {
    const result = await env.DB.prepare("DELETE FROM links WHERE code=?").bind(match[1]).run();
    if (!result.meta.changes) return json({ error: "Link not found." }, 404);
    if (env.LINKS_KV) ctx.waitUntil(env.LINKS_KV.delete(match[1]).catch(() => {}));
    return json({ ok: true });
  }

  if (request.method === "GET" && url.pathname === "/api/analytics") {
    const summary = await env.DB.prepare(`
      SELECT COUNT(*) AS total_clicks,
        COUNT(DISTINCT code) AS links_clicked
      FROM click_events
    `).first();
    const byDay = await env.DB.prepare(`
      SELECT substr(clicked_at,1,10) AS day, COUNT(*) AS clicks
      FROM click_events
      WHERE clicked_at >= datetime('now','-29 days')
      GROUP BY substr(clicked_at,1,10) ORDER BY day
    `).all();
    const top = await env.DB.prepare(`
      SELECT l.code,l.title,COUNT(c.id) AS clicks
      FROM links l LEFT JOIN click_events c ON c.code=l.code
      GROUP BY l.code ORDER BY clicks DESC LIMIT 10
    `).all();
    return json({ summary, by_day: byDay.results || [], top_links: top.results || [] });
  }

  return json({ error: "Not found" }, 404);
}

async function redirect(request, env, ctx, code) {
  let row = null;
  let d1Failed = false;
  try {
    row = await env.DB.prepare(
      "SELECT code,destination_url,enabled FROM links WHERE code=?"
    ).bind(code).first();
  } catch (_) {
    d1Failed = true;
  }

  // KV is only a disaster-recovery fallback if D1 cannot be reached.
  if (!row && d1Failed && env.LINKS_KV) {
    try {
      const cached = await env.LINKS_KV.get(code, "json");
      if (cached) row = cached;
    } catch (_) {}
  }

  if (!row) return new Response("Short link not found.", { status: 404 });
  if (!row.enabled) return new Response("This short link is disabled.", { status: 410 });
  if (!validUrl(row.destination_url)) return new Response("Saved destination is invalid.", { status: 502 });

  // Analytics is best-effort and must never delay or prevent the redirect.
  if (!d1Failed) {
    const event = env.DB.prepare(`
      INSERT INTO click_events (code,country,user_agent,referer)
      VALUES (?,?,?,?)
    `).bind(
      code,
      request.cf?.country || null,
      request.headers.get("user-agent") || null,
      request.headers.get("referer") || null
    ).run().catch(() => {});
    ctx.waitUntil(event);
  }
  // Redirect always goes to the real saved destination — never the display-only wrap.
  return Response.redirect(row.destination_url, 302);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) return api(request, env, ctx, url);

    if (request.method === "GET" && url.pathname === "/health") {
      return json({ ok: true, service: "LINK AI" });
    }

    const match = url.pathname.match(/^\/([A-Z0-9]{5,12})\/?$/i);
    if (match && request.method === "GET") return redirect(request, env, ctx, match[1].toUpperCase());

    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response("LINK AI is running. Upload the dashboard assets to /public.", { status: 200 });
  }
};
