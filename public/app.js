const $ = (id) => document.getElementById(id);
let token = sessionStorage.getItem("linkai_token") || "";
let links = [];

async function request(path, options = {}) {
  const headers = {
    ...(options.headers || {}),
    authorization: `Bearer ${token}`,
  };
  if (options.body) headers["content-type"] = "application/json";

  const response = await fetch(path, { ...options, headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `Request failed (${response.status})`);
  }
  return data;
}

function showApp() {
  if ($("loginPanel")) $("loginPanel").hidden = true;
  if ($("app")) $("app").hidden = false;
  loadAll();
}

function lock() {
  token = "";
  sessionStorage.removeItem("linkai_token");
  if ($("app")) $("app").hidden = true;
  if ($("loginPanel")) $("loginPanel").hidden = false;
}

$("loginForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  token = ($("password")?.value || "").trim();
  sessionStorage.setItem("linkai_token", token);
  try {
    await request("/api/links");
    if ($("loginMessage")) $("loginMessage").textContent = "";
    showApp();
  } catch (err) {
    if ($("loginMessage")) $("loginMessage").textContent = err.message;
    lock();
  }
});

$("logoutBtn")?.addEventListener("click", lock);

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[c]));
}

function typeName(k) {
  return ({
    simple: "Simple",
    google: "Google Translate",
    microsoft: "Microsoft",
    yandex: "Yandex",
  }[k] || k || "Simple");
}

function linkFor(row) {
  const dest = row.destination_url || "";
  return `${location.origin}/${encodeURIComponent(row.code)}?${encodeURIComponent(dest)}`;
}

async function copyText(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
  if (btn) {
    const old = btn.textContent;
    btn.textContent = "Copied";
    setTimeout(() => { btn.textContent = old; }, 1200);
  }
}

function renderLinks() {
  const q = ($("search")?.value || "").toLowerCase().trim();
  const filtered = links.filter((x) =>
    `${x.title || ""} ${x.code || ""} ${x.destination_url || ""} ${x.kind || ""}`
      .toLowerCase()
      .includes(q)
  );

  if ($("linksBody")) {
    $("linksBody").innerHTML = filtered.length
      ? filtered.map((x) => {
          const code = escapeHtml(x.code);
          const href = escapeHtml(x.short_url || linkFor(x));
          return `
            <tr>
              <td>
                <strong>${escapeHtml(x.title || "Untitled link")}</strong>
                <small>${code} · <a href="${href}" target="_blank" rel="noopener">Open short link</a></small>
              </td>
              <td><span class="tag">${escapeHtml(typeName(x.kind))}</span></td>
              <td>${Number(x.clicks || 0).toLocaleString()}</td>
              <td>${x.enabled ? "Active" : "Disabled"}</td>
              <td>
                <div class="row-actions">
                  <button type="button" data-action="copy" data-code="${code}">Copy</button>
                  <button type="button" data-action="edit" data-code="${code}">Edit</button>
                  <button type="button" data-action="toggle" data-code="${code}">${x.enabled ? "Disable" : "Enable"}</button>
                  <button type="button" class="danger" data-action="delete" data-code="${code}">Delete</button>
                </div>
              </td>
            </tr>`;
        }).join("")
      : `<tr><td colspan="5">No links found.</td></tr>`;
  }

  if ($("totalLinks")) $("totalLinks").textContent = links.length;
}

async function loadLinks() {
  const data = await request("/api/links");
  links = Array.isArray(data) ? data : (data.links || []);
  renderLinks();
}

async function loadAnalytics() {
  try {
    const a = await request("/api/analytics");
    const totalClicks = Number(a.summary?.total_clicks || 0).toLocaleString();
    const clickedLinks = Number(a.summary?.links_clicked || 0).toLocaleString();

    if ($("totalClicks")) $("totalClicks").textContent = totalClicks;
    if ($("clickedLinks")) $("clickedLinks").textContent = clickedLinks;
    if ($("analyticsSummary")) $("analyticsSummary").textContent = `${totalClicks} recorded clicks`;
    if ($("topLinks")) {
      $("topLinks").innerHTML = (a.top_links || []).length
        ? a.top_links.map((x) => `
            <div class="top-link">
              <span>${escapeHtml(x.title || x.code)} (${escapeHtml(x.code)})</span>
              <b>${Number(x.clicks || 0).toLocaleString()}</b>
            </div>`).join("")
        : "No click data yet.";
    }
  } catch (err) {
    if ($("analyticsSummary")) {
      $("analyticsSummary").textContent = `Analytics temporarily unavailable: ${err.message}. Redirects are handled separately.`;
    }
  }
}

async function loadAll() {
  try {
    await loadLinks();
    await loadAnalytics();
  } catch (err) {
    if ($("loginMessage")) $("loginMessage").textContent = err.message;
    lock();
  }
}

// Optional Quick Type card buttons if present in HTML
document.querySelectorAll(".type-card[data-type]").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".type-card[data-type]").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    if ($("kind")) $("kind").value = btn.dataset.type;
  });
});

$("createForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if ($("createMessage")) $("createMessage").textContent = "Creating…";

  try {
    const payload = {
      title: ($("title")?.value || "").trim(),
      kind: $("kind")?.value || "simple",
      destination_url: ($("destination")?.value || "").trim(),
    };
    const row = await request("/api/links", {
      method: "POST",
      body: JSON.stringify(payload),
    });

    const shortUrl = row.short_url || linkFor(row);
    if ($("createdResult")) {
      $("createdResult").hidden = false;
      $("createdResult").innerHTML = `
        <b>Created: ${escapeHtml(row.code)}</b>
        <p><a href="${escapeHtml(shortUrl)}" target="_blank" rel="noopener">${escapeHtml(shortUrl)}</a></p>
        <button type="button" class="outline" id="copyNew">Copy short link</button>`;
      $("copyNew")?.addEventListener("click", (ev) => copyText(shortUrl, ev.currentTarget));
    }

    if ($("createMessage")) $("createMessage").textContent = "Link saved.";
    $("createForm").reset();
    await loadAll();
  } catch (err) {
    if ($("createMessage")) $("createMessage").textContent = err.message;
  }
});

$("linksBody")?.addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-action]");
  if (!btn) return;
  const row = links.find((x) => String(x.code) === String(btn.dataset.code));
  if (!row) return;

  const codeParam = encodeURIComponent(row.code);
  try {
    if (btn.dataset.action === "copy") {
      await copyText(row.short_url || linkFor(row), btn);
    } else if (btn.dataset.action === "edit") {
      if ($("editCode")) $("editCode").value = row.code;
      if ($("editTitle")) $("editTitle").value = row.title || "";
      if ($("editKind")) $("editKind").value = row.kind || "simple";
      if ($("editDestination")) $("editDestination").value = row.destination_url || "";
      if ($("editMessage")) $("editMessage").textContent = "";
      $("editDialog")?.showModal();
    } else if (btn.dataset.action === "toggle") {
      await request(`/api/links/${codeParam}`, {
        method: "PATCH",
        body: JSON.stringify({ enabled: !row.enabled }),
      });
      await loadAll();
    } else if (btn.dataset.action === "delete" && confirm(`Delete ${row.code}?`)) {
      await request(`/api/links/${codeParam}`, { method: "DELETE" });
      await loadAll();
    }
  } catch (err) {
    alert(err.message);
  }
});

$("editForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const codeParam = encodeURIComponent($("editCode")?.value || "");
  try {
    await request(`/api/links/${codeParam}`, {
      method: "PUT",
      body: JSON.stringify({
        title: ($("editTitle")?.value || "").trim(),
        kind: $("editKind")?.value || "simple",
        destination_url: ($("editDestination")?.value || "").trim(),
      }),
    });
    $("editDialog")?.close();
    await loadAll();
  } catch (err) {
    if ($("editMessage")) $("editMessage").textContent = err.message;
  }
});

$("closeDialog")?.addEventListener("click", () => $("editDialog")?.close());
$("cancelEdit")?.addEventListener("click", () => $("editDialog")?.close());
$("search")?.addEventListener("input", renderLinks);
$("refreshAnalytics")?.addEventListener("click", loadAnalytics);

if (token) {
  request("/api/links").then(showApp).catch(() => lock());
}
