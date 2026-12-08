/** Single-page admin view of usage and budgets. Talks to /admin/api with the admin token. */
export const ADMIN_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Home AI – Usage</title>
<style>
  :root { color-scheme: light dark; --b: #8884; }
  body { font: 15px/1.45 system-ui, sans-serif; max-width: 1100px; margin: 24px auto; padding: 0 16px; }
  h1 { font-size: 22px; } h2 { font-size: 17px; margin-top: 28px; }
  table { border-collapse: collapse; width: 100%; }
  th, td { border-bottom: 1px solid var(--b); padding: 6px 8px; text-align: left; }
  td.n, th.n { text-align: right; font-variant-numeric: tabular-nums; }
  input, select, button { font: inherit; padding: 3px 6px; }
  input.usd { width: 80px; } input.models { width: 220px; }
  .row { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
  .kpi { border: 1px solid var(--b); border-radius: 8px; padding: 10px 14px; min-width: 160px; }
  .kpi b { display: block; font-size: 20px; }
  .bar { height: 8px; background: #8883; border-radius: 4px; overflow: hidden; width: 120px; display: inline-block; vertical-align: middle; }
  .bar i { display: block; height: 100%; background: #3b82f6; }
  .bar i.warn { background: #f59e0b; } .bar i.over { background: #ef4444; }
  #msg { min-height: 1.4em; color: #ef4444; }
  .hidden { display: none; }
</style>
</head>
<body>
<h1>Home AI – Usage and budgets</h1>
<div id="login" class="row">
  <input id="token" type="password" placeholder="Admin token" size="40">
  <button id="go">Sign in</button>
</div>
<div id="app" class="hidden">
  <div class="row">
    <label>Month: <input id="month" type="month"></label>
    <button id="csv">Download CSV</button>
    <button id="logout">Sign out</button>
  </div>
  <div class="row" style="margin-top:16px">
    <div class="kpi">Family spend<b id="famCost">–</b></div>
    <div class="kpi">Family monthly budget (USD)<br>
      <input id="famLimit" class="usd" type="number" min="0" step="1"> <button id="famSave">Save</button></div>
    <div class="kpi">Default member budget<b id="defLimit">–</b></div>
  </div>
  <h2>Members</h2>
  <table><thead><tr><th>Member</th><th class="n">Calls</th><th class="n">Input</th><th class="n">Output</th>
    <th class="n">Spend (USD)</th><th>Budget (USD)</th><th>Over budget</th><th>Allowed models</th><th></th></tr></thead>
    <tbody id="users"></tbody></table>
  <h2>Models</h2>
  <table><thead><tr><th>Model</th><th>Provider</th><th class="n">Calls</th><th class="n">Input</th>
    <th class="n">Output</th><th class="n">USD</th></tr></thead><tbody id="models"></tbody></table>
  <h2>Daily</h2>
  <table><thead><tr><th>Day</th><th class="n">Calls</th><th class="n">USD</th></tr></thead><tbody id="days"></tbody></table>
</div>
<p id="msg"></p>
<script>
const $ = (id) => document.getElementById(id);
const fmt = new Intl.NumberFormat("en-US");
const usd = (v) => (v ?? 0).toFixed(4);
let token = sessionStorage.getItem("adminToken") || "";

async function api(path, opts = {}) {
  const res = await fetch(path, { ...opts, headers: { authorization: "Bearer " + token, "content-type": "application/json", ...(opts.headers || {}) } });
  if (res.status === 401) { logout(); throw new Error("Invalid token"); }
  if (!res.ok) throw new Error(await res.text());
  return res;
}
function cell(tr, text, cls) { const td = document.createElement("td"); td.textContent = text; if (cls) td.className = cls; tr.appendChild(td); return td; }

async function load() {
  $("msg").textContent = "";
  const q = $("month").value ? "?month=" + $("month").value : "";
  const s = await (await api("/admin/api/summary" + q)).json();
  $("month").value = s.month;
  $("famCost").textContent = usd(s.family.costUsd) + " USD";
  $("famLimit").value = s.family.limitUsd ?? "";
  $("defLimit").textContent = s.defaults.userMonthlyUsd == null ? "none" : s.defaults.userMonthlyUsd + " USD (" + s.defaults.overBudgetMode + ")";
  const users = $("users"); users.replaceChildren();
  for (const u of s.users) {
    const tr = document.createElement("tr");
    cell(tr, u.email || u.userId);
    cell(tr, fmt.format(u.calls), "n"); cell(tr, fmt.format(u.inputTokens), "n"); cell(tr, fmt.format(u.outputTokens), "n");
    const c = cell(tr, usd(u.costUsd) + " ", "n");
    const limit = u.limitUsd ?? s.defaults.userMonthlyUsd;
    if (limit) {
      const pct = Math.min(100, (u.costUsd / limit) * 100);
      const bar = document.createElement("span"); bar.className = "bar";
      const i = document.createElement("i"); i.style.width = pct + "%"; i.className = pct >= 100 ? "over" : pct >= 80 ? "warn" : "";
      bar.appendChild(i); c.appendChild(bar);
    }
    const lim = document.createElement("input"); lim.type = "number"; lim.min = "0"; lim.step = "1"; lim.className = "usd";
    lim.value = u.limitUsd ?? ""; lim.placeholder = "default"; cell(tr, "").appendChild(lim);
    const mode = document.createElement("select");
    for (const [v, t] of [["", "default"], ["downgrade", "cheap model only"], ["block", "block"]]) { const o = new Option(t, v); mode.add(o); }
    mode.value = u.mode || ""; cell(tr, "").appendChild(mode);
    const models = document.createElement("input"); models.className = "models"; models.placeholder = "all";
    models.value = (u.allowedModels || []).join(", "); models.title = "Comma-separated: " + s.availableModels.join(", ");
    cell(tr, "").appendChild(models);
    const btn = document.createElement("button"); btn.textContent = "Save";
    btn.onclick = async () => {
      const list = models.value.split(",").map((x) => x.trim()).filter(Boolean);
      await api("/admin/api/budgets/" + encodeURIComponent(u.userId), { method: "PUT", body: JSON.stringify({
        email: u.email, monthlyUsd: lim.value === "" ? null : Number(lim.value), mode: mode.value || null, allowedModels: list.length ? list : null }) });
      load().catch(show);
    };
    cell(tr, "").appendChild(btn);
    users.appendChild(tr);
  }
  const mt = $("models"); mt.replaceChildren();
  for (const m of s.models) { const tr = document.createElement("tr"); cell(tr, m.model); cell(tr, m.provider || ""); cell(tr, fmt.format(m.calls), "n");
    cell(tr, fmt.format(m.inputTokens), "n"); cell(tr, fmt.format(m.outputTokens), "n"); cell(tr, usd(m.costUsd), "n"); mt.appendChild(tr); }
  const dt = $("days"); dt.replaceChildren();
  for (const d of s.days) { const tr = document.createElement("tr"); cell(tr, d.day); cell(tr, fmt.format(d.calls), "n"); cell(tr, usd(d.costUsd), "n"); dt.appendChild(tr); }
}
function show(e) { $("msg").textContent = e.message || String(e); }
function logout() { token = ""; sessionStorage.removeItem("adminToken"); $("app").classList.add("hidden"); $("login").classList.remove("hidden"); }
function start() { $("login").classList.add("hidden"); $("app").classList.remove("hidden"); load().catch(show); }
$("go").onclick = () => { token = $("token").value.trim(); sessionStorage.setItem("adminToken", token); start(); };
$("logout").onclick = logout;
$("month").onchange = () => load().catch(show);
$("famSave").onclick = async () => {
  await api("/admin/api/family", { method: "PUT", body: JSON.stringify({ monthlyUsd: $("famLimit").value === "" ? null : Number($("famLimit").value) }) });
  load().catch(show);
};
$("csv").onclick = async () => {
  const res = await api("/admin/api/events.csv?month=" + $("month").value);
  const a = document.createElement("a"); a.href = URL.createObjectURL(await res.blob()); a.download = "usage-" + $("month").value + ".csv"; a.click();
};
if (token) start();
</script>
</body>
</html>`;
