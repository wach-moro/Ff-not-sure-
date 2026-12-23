const $ = id => document.getElementById(id);
let token = sessionStorage.getItem("linkai_token") || "";
let links = [];

async function request(path, options = {}) {
  const headers = { ...(options.headers || {}), "authorization": `Bearer ${token}` };
  if (options.body) headers["content-type"] = "application/json";
  const response = await fetch(path, { ...options, headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}
function showApp() {
  $("loginPanel").hidden = true;
  $("app").hidden = false;
  loadAll();
}
function lock() {
  token = "";
  sessionStorage.removeItem("linkai_token");
  $("app").hidden = true;
  $("loginPanel").hidden = false;
}
$("loginForm").addEventListener("submit", async e => {
  e.preventDefault();
  token = $("password").value;
  sessionStorage.setItem("linkai_token", token);
  try { await request("/api/links"); $("loginMessage").textContent = ""; showApp(); }
  catch (err) { $("loginMessage").textContent = err.message; lock(); }
});
$("logoutBtn").addEventListener("click", lock);

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
}
function typeName(k) {
  return ({ simple:"Simple", google:"Google Translate", microsoft:"Microsoft", yandex:"Yandex" })[k] || k;
}
// Deterministic "display-only" code derived from the real short code.
// Must stay identical to the same function in src/index.js.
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
function linkFor(row) {
  const wrap = wrapForKind(row.kind, row.code);
  return wrap ? `${location.origin}/${row.code}?${wrap}` : `${location.origin}/${row.code}`;
}
function renderLinks() {
  const q = $("search").value.toLowerCase();
  const filtered = links.filter(x => `${x.title} ${x.code} ${x.destination_url} ${x.kind}`.toLowerCase().includes(q));
  $("linksBody").innerHTML = filtered.length ? filtered.map(x => `
    <tr>
      <td><strong>${escapeHtml(x.title || "Untitled link")}</strong><small>${escapeHtml(x.code)} · <a href="${escapeHtml(linkFor(x))}" target="_blank" rel="noopener">Open short link</a></small></td>
      <td><span class="tag">${escapeHtml(typeName(x.kind))}</span></td>
      <td>${Number(x.clicks || 0).toLocaleString()}</td>
      <td>${x.enabled ? "Active" : "Disabled"}</td>
      <td><div class="row-actions">
        <button data-action="copy" data-code="${x.code}">Copy</button>
        <button data-action="edit" data-code="${x.code}">Edit</button>
        <button data-action="toggle" data-code="${x.code}">${x.enabled ? "Disable" : "Enable"}</button>
        <button class="danger" data-action="delete" data-code="${x.code}">Delete</button>
      </div></td>
    </tr>`).join("") : `<tr><td colspan="5">No links found.</td></tr>`;
  $("totalLinks").textContent = links.length;
}
async function loadLinks() {
  links = await request("/api/links");
  renderLinks();
}
async function loadAnalytics() {
  try {
    const a = await request("/api/analytics");
    $("totalClicks").textContent = Number(a.summary?.total_clicks || 0).toLocaleString();
    $("clickedLinks").textContent = Number(a.summary?.links_clicked || 0).toLocaleString();
    $("analyticsSummary").textContent = `${Number(a.summary?.total_clicks || 0).toLocaleString()} recorded clicks`;
    $("topLinks").innerHTML = (a.top_links || []).map(x => `<div class="top-link"><span>${escapeHtml(x.title || x.code)} (${escapeHtml(x.code)})</span><b>${Number(x.clicks).toLocaleString()}</b></div>`).join("") || "No click data yet.";
  } catch (err) {
    $("analyticsSummary").textContent = `Analytics temporarily unavailable: ${err.message}. Redirects are handled separately.`;
  }
}
async function loadAll() {
  try { await loadLinks(); await loadAnalytics(); }
  catch (err) { $("loginMessage").textContent = err.message; lock(); }
}
$("createForm").addEventListener("submit", async e => {
  e.preventDefault();
  $("createMessage").textContent = "Creating…";
  try {
    const row = await request("/api/links", { method:"POST", body:JSON.stringify({
      title:$("title").value, kind:$("kind").value, destination_url:$("destination").value
    })});
    $("createdResult").hidden = false;
    $("createdResult").innerHTML = `<b>Created: ${escapeHtml(row.code)}</b><p><a href="${escapeHtml(row.short_url)}" target="_blank" rel="noopener">${escapeHtml(row.short_url)}</a></p><button class="outline" id="copyNew">Copy short link</button>`;
    $("copyNew").addEventListener("click", () => navigator.clipboard.writeText(row.short_url));
    $("createMessage").textContent = "Link saved.";
    $("createForm").reset();
    await loadAll();
  } catch (err) { $("createMessage").textContent = err.message; }
});
$("linksBody").addEventListener("click", async e => {
  const btn = e.target.closest("button[data-action]");
  if (!btn) return;
  const row = links.find(x => x.code === btn.dataset.code);
  if (!row) return;
  try {
    if (btn.dataset.action === "copy") await navigator.clipboard.writeText(linkFor(row));
    if (btn.dataset.action === "edit") {
      $("editCode").value = row.code; $("editTitle").value = row.title || "";
      $("editKind").value = row.kind; $("editDestination").value = row.destination_url;
      $("editMessage").textContent = ""; $("editDialog").showModal();
    }
    if (btn.dataset.action === "toggle") {
      await request(`/api/links/${row.code}`, { method:"PATCH", body:JSON.stringify({enabled:!row.enabled}) });
      await loadAll();
    }
    if (btn.dataset.action === "delete" && confirm(`Delete ${row.code}?`)) {
      await request(`/api/links/${row.code}`, { method:"DELETE" }); await loadAll();
    }
  } catch (err) { alert(err.message); }
});
$("editForm").addEventListener("submit", async e => {
  e.preventDefault();
  try {
    await request(`/api/links/${$("editCode").value}`, { method:"PUT", body:JSON.stringify({
      title:$("editTitle").value, kind:$("editKind").value, destination_url:$("editDestination").value
    })});
    $("editDialog").close(); await loadAll();
  } catch (err) { $("editMessage").textContent = err.message; }
});
$("closeDialog").addEventListener("click", () => $("editDialog").close());
$("cancelEdit").addEventListener("click", () => $("editDialog").close());
$("search").addEventListener("input", renderLinks);
$("refreshAnalytics").addEventListener("click", loadAnalytics);

if (token) {
  request("/api/links").then(showApp).catch(() => lock());
}
