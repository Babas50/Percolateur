// Percolateur : application cliente (aucune dépendance, aucune donnée envoyée à un serveur)
const STORE_KEY = "iq:v1";
const HISTORY_DAYS = 30;
const $ = (s, el = document) => el.querySelector(s);
const app = $("#app");

// ---------- état local ----------
const defaults = { pins: [], topics: [], customCats: [], hiddenCats: [], theme: "auto", lastVisit: 0 };
let state = load();
function load() {
  try { return { ...defaults, ...JSON.parse(localStorage.getItem(STORE_KEY) || "{}") }; } catch { return { ...defaults }; }
}
function save() { localStorage.setItem(STORE_KEY, JSON.stringify(state)); updateBadges(); }

// ---------- utilitaires ----------
const esc = (s = "") => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const norm = (s = "") => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const uid = () => Math.random().toString(36).slice(2, 10);
const fmtDay = (d) => new Date(d + "T12:00:00").toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
const fmtShortDay = (d) => new Date(d + "T12:00:00").toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" });
const fmtTime = (ts) => new Date(ts).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
const safeUrl = (u = "") => (/^https?:\/\//i.test(u) ? u : "#");
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("show"), 2200); }

// Mots-clés : "inflation, taux BCE, -football" -> au moins un mot positif, aucun négatif
function parseKeywords(str) { return str.split(",").map((k) => k.trim()).filter(Boolean); }
function matcher(keywords) {
  const pos = [], neg = [];
  for (const k of keywords) (k.startsWith("-") ? neg : pos).push(norm(k.replace(/^-/, "")).trim());
  const re = (k) => new RegExp(`(^|[^a-z0-9])${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i");
  const P = pos.filter(Boolean).map(re), N = neg.filter(Boolean).map(re);
  return (item) => { const t = norm(`${item.title} ${item.excerpt || ""}`); return P.some((r) => r.test(t)) && !N.some((r) => r.test(t)); };
}
const STOP = new Set("avec dans pour plus mais sans sous entre apres avant contre selon depuis leur leurs elle elles nous vous sont etait etre avoir fait faire cette celui celle ceux comme tout tous toute toutes quand dont donc encore aussi tres bien meme alors deux trois face vers chez lors fois ainsi direct video".split(" "));
function suggestKeywords(title) { return [...new Set(norm(title).split(/[^a-z0-9]+/).filter((w) => w.length >= 5 && !STOP.has(w)))].slice(0, 3); }

// ---------- données ----------
let edition = null, daysIndex = [], archives = new Map(), loadError = null;
async function getJSON(url) { const r = await fetch(url, { cache: "no-cache" }); if (!r.ok) throw new Error(r.status); return r.json(); }
async function loadEdition() {
  try {
    [edition, { days: daysIndex }] = await Promise.all([getJSON("data/latest.json"), getJSON("data/index.json")]);
    loadError = null;
  } catch (e) { loadError = e; }
}
async function loadArchives() {
  const want = daysIndex.slice(0, HISTORY_DAYS).filter((d) => !archives.has(d));
  await Promise.all(want.map(async (d) => { try { archives.set(d, (await getJSON(`data/archive/${d}.json`)).items); } catch { archives.set(d, []); } }));
}
const allToday = () => {
  if (!edition) return [];
  const m = new Map();
  for (const c of edition.categories) for (const i of c.items) if (!m.has(i.link)) m.set(i.link, { ...i, cat: c.id, catLabel: c.label });
  return [...m.values()].sort((a, b) => b.ts - a.ts);
};
function categoryList() {
  const base = (edition?.categories || []).filter((c) => !state.hiddenCats.includes(c.id)).map((c) => ({ id: c.id, label: c.label, emoji: c.emoji, items: c.items }));
  const all = allToday();
  const custom = state.customCats.map((c) => ({ id: "c:" + c.id, label: c.label, emoji: c.emoji || "🏷️", custom: true, items: all.filter(matcher(c.keywords)) }));
  return [...base, ...custom];
}

// ---------- rendu des articles ----------
const isPinned = (link) => state.pins.some((p) => p.link === link);
function itemHTML(i, { showCat = true, note = false } = {}) {
  const pinned = isPinned(i.link);
  const pin = state.pins.find((p) => p.link === i.link);
  return `<article class="card item ${i.image ? "has-img" : ""}" data-link="${esc(i.link)}">
    ${i.image ? `<img src="${esc(safeUrl(i.image))}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ""}
    <div>
      <h3><a href="${esc(safeUrl(i.link))}" target="_blank" rel="noopener">${esc(i.title)}</a></h3>
      <div class="meta"><span>${esc(i.source)}</span>${i.ts ? `<span>${fmtTime(i.ts)}</span>` : ""}${showCat && i.catLabel ? `<span class="tagc">${esc(i.catLabel)}</span>` : ""}</div>
      ${i.excerpt ? `<p>${esc(i.excerpt)}</p>` : ""}
    </div>
    <div class="actions">
      <button class="act" data-act="pin" aria-pressed="${pinned}" title="${pinned ? "Retirer des épingles" : "Épingler"}" aria-label="Épingler">📌</button>
      <button class="act" data-act="follow" title="Suivre ce sujet" aria-label="Suivre ce sujet">🔭</button>
      ${note ? `<button class="act" data-act="note" title="Ajouter une note" aria-label="Note">✏️</button>` : ""}
    </div>
    ${note && pin?.note ? `<div class="note">📝 ${esc(pin.note)}</div>` : ""}
  </article>`;
}
function findItem(link) { return allToday().find((i) => i.link === link) || state.pins.find((p) => p.link === link) || [...archives.values()].flat().find((i) => i.link === link); }

// ---------- vues ----------
let currentCat = "all", query = "";
const views = {
  jour() {
    if (!edition) return emptyData();
    const cats = categoryList();
    const coffee = edition.coffee || [];
    let items = currentCat === "all" ? allToday().filter((i) => !state.hiddenCats.includes(i.cat)) : (cats.find((c) => c.id === currentCat)?.items || []).map((i) => ({ ...i, catLabel: i.catLabel || cats.find((c) => c.id === currentCat)?.label }));
    if (query) { const q = norm(query); items = items.filter((i) => norm(i.title + " " + i.excerpt).includes(q)); }
    const fresh = state.lastVisit ? allToday().filter((i) => i.ts > state.lastVisit).length : 0;
    return `
      ${edition.digest ? `<section class="section card digest"><div class="kicker">En 30 secondes</div><ul>${edition.digest.bullets.map((b) => `<li>${esc(b)}</li>`).join("")}</ul><div class="muted small">Résumé généré automatiquement à partir des titres du jour.</div></section>` : ""}
      <section class="section">
        <div class="section-head"><div><div class="kicker">Devant la machine à café</div><h2>Ce dont tout le monde parle</h2></div></div>
        <div class="card coffee"><ol>${coffee.map((t) => `<li>
          <h3><a href="${esc(safeUrl(t.links[0]?.link))}" target="_blank" rel="noopener">${esc(t.title)}</a></h3>
          ${t.sources > 1 ? `<span class="hot" title="Sujet repris par ${t.sources} rédactions">🔥 ${t.sources} sources</span>` : "<span></span>"}
          ${t.excerpt ? `<p>${esc(t.excerpt)}</p>` : ""}
          <div class="also">${t.links.map((l) => `<a class="chip-link" href="${esc(safeUrl(l.link))}" target="_blank" rel="noopener" title="${esc(l.title)}">${esc(l.source)} ↗</a>`).join("")}</div>
        </li>`).join("")}</ol></div>
      </section>
      <section class="section">
        <div class="section-head"><div><div class="kicker">L'essentiel</div><h2>Fil du jour</h2></div>${fresh ? `<span class="muted small">${fresh} nouveau${fresh > 1 ? "x" : ""} depuis votre dernière visite</span>` : ""}</div>
        <div class="toolbar"><input class="search" id="q" type="search" placeholder="Rechercher dans l'édition…" value="${esc(query)}" aria-label="Rechercher"></div>
        <div class="chips" role="toolbar" aria-label="Catégories">
          <button class="chip" data-cat="all" aria-pressed="${currentCat === "all"}">Tout</button>
          ${cats.map((c) => `<button class="chip" data-cat="${esc(c.id)}" aria-pressed="${currentCat === c.id}">${esc(c.emoji || "")} ${esc(c.label)}<span class="n">${c.items.length}</span></button>`).join("")}
          <button class="chip" data-go="#/reglages" title="Ajouter une catégorie">＋</button>
        </div>
        <div class="items">${items.length ? items.map((i) => itemHTML(i, { showCat: currentCat === "all" || currentCat.startsWith("c:") })).join("") : `<div class="card empty"><span class="big">🔍</span>Aucun article ${query ? "pour cette recherche" : "dans cette catégorie aujourd'hui"}.</div>`}</div>
      </section>`;
  },

  epingles() {
    if (!state.pins.length) return `<div class="card empty"><span class="big">📌</span>Aucune épingle pour l'instant.<br>Touchez 📌 sur un article pour le garder ici, même après la fin de la journée.</div>`;
    const pins = state.pins.slice().sort((a, b) => b.pinnedAt - a.pinnedAt);
    return `<section class="section"><div class="section-head"><div><div class="kicker">À garder</div><h2>Mes épingles</h2></div><span class="muted small">${pins.length} article${pins.length > 1 ? "s" : ""}</span></div>
      <div class="items">${pins.map((p) => itemHTML(p, { note: true })).join("")}</div></section>`;
  },

  suivis() {
    const form = `<form class="card form" id="topic-form">
      <div class="kicker">Nouveau suivi</div>
      <label>Nom du sujet<input name="name" required placeholder="Ex. : Réforme des retraites"></label>
      <label>Mots-clés (séparés par des virgules, « - » pour exclure)<input name="kw" required placeholder="retraites, âge légal, -football"></label>
      <div class="row"><button class="btn primary">Suivre ce sujet</button><span class="muted small">Recherche dans les ${HISTORY_DAYS} derniers jours, puis chaque matin.</span></div>
    </form>`;
    if (!state.topics.length) return `<section class="section"><div class="section-head"><div><div class="kicker">Dans la durée</div><h2>Sujets suivis</h2></div></div>
      <div class="card empty"><span class="big">🔭</span>Suivez l'évolution d'une affaire, d'une réforme ou d'un conflit : chaque nouvel article apparaît sur sa frise chronologique.</div><br>${form}</section>`;
    const days = daysIndex.slice(0, HISTORY_DAYS);
    const loading = days.some((d) => !archives.has(d));
    return `<section class="section"><div class="section-head"><div><div class="kicker">Dans la durée</div><h2>Sujets suivis</h2></div></div>
      ${loading ? `<div class="banner">Chargement de l'historique…</div>` : ""}
      ${state.topics.map((t) => topicHTML(t, days)).join("")}
      ${form}</section>`;
  },

  culture() {
    const c = edition?.culture;
    if (!c) return emptyData();
    return `
      ${c.featured ? `<section class="section card feat">${c.featured.image ? `<img src="${esc(safeUrl(c.featured.image))}" alt="" loading="lazy">` : ""}<div class="body"><div class="kicker">${esc(c.featured.label || "Article du jour")}</div><h3>${esc(c.featured.title)}</h3><p>${esc(c.featured.extract)}</p><a class="btn" href="${esc(safeUrl(c.featured.link))}" target="_blank" rel="noopener">Lire sur Wikipédia ↗</a></div></section>` : ""}
      ${c.onThisDay?.length ? `<section class="section"><div class="section-head"><div><div class="kicker">Éphéméride</div><h2>Un ${esc(fmtDay(edition.date).split(" ").slice(1).join(" "))}…</h2></div></div>
        <div class="card"><ul class="ephem">${c.onThisDay.map((e) => `<li><b>${esc(e.year)}</b><span>${esc(e.text)}${e.link ? ` <a class="chip-link" href="${esc(safeUrl(e.link))}" target="_blank" rel="noopener">en savoir plus ↗</a>` : ""}</span></li>`).join("")}</ul></div></section>` : ""}
      ${c.mostRead?.length ? `<section class="section"><div class="section-head"><div><div class="kicker">Curiosité</div><h2>Les plus lus hier sur Wikipédia</h2></div></div>
        <div class="card"><ul class="list">${c.mostRead.map((a) => `<li><div class="grow"><a href="${esc(safeUrl(a.link))}" target="_blank" rel="noopener"><b>${esc(a.title)}</b></a><div class="muted small">${esc(a.description)}</div></div></li>`).join("")}</ul></div></section>` : ""}
      ${!c.featured && !c.onThisDay?.length ? `<div class="card empty"><span class="big">🎓</span>La rubrique culture n'a pas pu être chargée aujourd'hui.</div>` : ""}
      <p class="muted small">Contenus : ${esc(c.attribution)}.</p>`;
  },

  reglages() {
    const cats = edition?.categories || [];
    return `
      <section class="section"><div class="section-head"><div><div class="kicker">Personnaliser</div><h2>Mes catégories</h2></div></div>
        <div class="card">
          <ul class="list">
            ${state.customCats.map((c) => `<li><span>${esc(c.emoji || "🏷️")}</span><div class="grow"><b>${esc(c.label)}</b><div class="muted small">${esc(c.keywords.join(", "))}</div></div><button class="btn" data-editcat="${c.id}">Modifier</button><button class="btn danger" data-delcat="${c.id}" aria-label="Supprimer">✕</button></li>`).join("") || `<li class="muted small">Aucune catégorie personnelle. Créez-en une à partir de mots-clés : elle filtrera toutes les sources du jour.</li>`}
          </ul>
          <form class="form" id="cat-form" style="border-top:1px solid var(--line)">
            <input type="hidden" name="cid">
            <div class="row"><label style="width:70px">Icône<input name="emoji" maxlength="2" placeholder="⚽"></label><label style="flex:1">Nom<input name="label" required placeholder="Ex. : Sport, Climat, Ma région…"></label></div>
            <label>Mots-clés (virgules, « - » pour exclure)<input name="kw" required placeholder="climat, GIEC, canicule, sécheresse"></label>
            <div class="row"><button class="btn primary">Enregistrer la catégorie</button></div>
          </form>
        </div>
      </section>
      <section class="section"><div class="section-head"><div><div class="kicker">Sources</div><h2>Rubriques affichées</h2></div></div>
        <div class="card"><ul class="list">${cats.map((c) => `<li><label class="switch grow"><input type="checkbox" data-togglecat="${esc(c.id)}" ${state.hiddenCats.includes(c.id) ? "" : "checked"}> ${esc(c.emoji || "")} ${esc(c.label)}</label><span class="muted small">${c.items.length} articles</span></li>`).join("")}</ul></div>
        <p class="muted small">Les flux RSS se modifient dans le fichier <code>sources.json</code> du dépôt GitHub.</p>
      </section>
      <section class="section"><div class="section-head"><div><div class="kicker">Affichage</div><h2>Thème</h2></div></div>
        <div class="card form"><div class="row">${["auto", "light", "dark"].map((t) => `<label class="switch"><input type="radio" name="theme" value="${t}" ${state.theme === t ? "checked" : ""}> ${{ auto: "Automatique", light: "Clair", dark: "Sombre" }[t]}</label>`).join("")}</div></div>
      </section>
      <section class="section"><div class="section-head"><div><div class="kicker">Mes données</div><h2>Sauvegarde</h2></div></div>
        <div class="card form">
          <p class="muted small" style="margin:0">Épingles, suivis et catégories restent dans ce navigateur. Exportez-les pour les sauvegarder ou les transférer sur un autre appareil.</p>
          <div class="row"><button class="btn" id="export">⬇️ Exporter</button><label class="btn">⬆️ Importer<input type="file" id="import" accept="application/json" hidden></label><button class="btn" id="install" hidden>📲 Installer l'application</button><button class="btn danger" id="reset">Tout effacer</button></div>
        </div>
      </section>
      <p class="muted small">Titres, liens et courts extraits proviennent des flux RSS publics des éditeurs ; chaque article se lit sur le site de sa source. ${edition ? `Édition générée le ${new Date(edition.generatedAt).toLocaleString("fr-FR")}.` : ""}</p>`;
  },
};

function topicHTML(t, days) {
  const m = matcher(t.keywords);
  const byDay = days.map((d) => ({ d, items: (archives.get(d) || []).filter(m) }));
  const max = Math.max(1, ...byDay.map((x) => x.items.length));
  const total = byDay.reduce((n, x) => n + x.items.length, 0);
  const withItems = byDay.filter((x) => x.items.length);
  const shown = withItems.slice(0, t.expanded ? 30 : 4);
  const seen = t.lastSeen || 0;
  return `<article class="card topic" data-topic="${t.id}">
    <div class="topic-head"><h3>${esc(t.name)}</h3><span class="muted small">${total} article${total > 1 ? "s" : ""} / ${days.length} j</span>
      <button class="act" data-topicedit="${t.id}" title="Modifier" aria-label="Modifier">✏️</button><button class="act" data-topicdel="${t.id}" title="Arrêter le suivi" aria-label="Supprimer">✕</button></div>
    <div class="kw">${t.keywords.map((k) => `<span>${esc(k)}</span>`).join("")}</div>
    <div class="spark" title="Articles par jour, du plus ancien au plus récent">${byDay.slice().reverse().map((x) => `<i class="${x.items.length ? "" : "zero"}" style="height:${Math.round((x.items.length / max) * 100)}%" title="${fmtShortDay(x.d)} : ${x.items.length}"></i>`).join("")}</div>
    ${shown.length ? `<ul class="timeline">${shown.map((x) => `<li class="day">${esc(fmtShortDay(x.d))} · ${x.items.length}</li>${x.items.slice(0, 5).map((i) => `<li class="ev">${i.ts > seen ? `<span class="new-dot">NOUVEAU</span>` : ""}<a href="${esc(safeUrl(i.link))}" target="_blank" rel="noopener">${esc(i.title)}</a> <span class="muted small">${esc(i.source)}</span></li>`).join("")}`).join("")}</ul>
      ${withItems.length > 4 ? `<button class="btn" data-topicmore="${t.id}" style="margin-top:10px">${t.expanded ? "Réduire" : `Voir toute la frise (${withItems.length} jours)`}</button>` : ""}` : `<p class="muted small">Aucun article ne correspond encore. Le suivi se mettra à jour avec les prochaines éditions.</p>`}
  </article>`;
}
function emptyData() {
  return `<div class="card empty"><span class="big">🗞️</span>${loadError ? "Impossible de charger l'édition du jour. Vérifiez votre connexion : la dernière édition consultée reste disponible hors ligne." : `<div class="skeleton"></div><br><div class="skeleton"></div>`}</div>`;
}

// ---------- navigation ----------
function route() { return (location.hash.replace(/^#\//, "") || "jour").split("?")[0]; }
async function render() {
  const v = views[route()] ? route() : "jour";
  document.querySelectorAll(".tabs a").forEach((a) => a.classList.toggle("active", a.dataset.view === v));
  app.innerHTML = views[v]();
  if (v === "suivis" && state.topics.length && daysIndex.slice(0, HISTORY_DAYS).some((d) => !archives.has(d))) {
    await loadArchives();
    if (route() === "suivis") app.innerHTML = views.suivis();
  }
  if (v === "suivis") { setTimeout(() => { state.topics.forEach((t) => (t.lastSeen = Date.now())); save(); }, 4000); }
  if (v === "reglages") setupInstall();
}
function updateBadges() {
  $("#badge-pins").textContent = state.pins.length || "";
  const today = allToday();
  const n = state.topics.reduce((acc, t) => acc + today.filter((i) => i.ts > (t.lastSeen || 0)).filter(matcher(t.keywords)).length, 0);
  $("#badge-topics").textContent = n ? (n > 99 ? "99+" : n) : "";
}

// ---------- dialogues ----------
function openTopicDialog(t = {}) {
  const d = $("#dlg");
  d.innerHTML = `<form class="form" method="dialog" id="dlg-form">
    <div class="kicker">${t.id ? "Modifier le suivi" : "Suivre ce sujet"}</div>
    <label>Nom du sujet<input name="name" required value="${esc(t.name || "")}"></label>
    <label>Mots-clés (virgules, « - » pour exclure)<input name="kw" required value="${esc((t.keywords || []).join(", "))}"></label>
    <p class="muted small" style="margin:0">Astuce : gardez 2 ou 3 mots caractéristiques (un nom propre fonctionne très bien).</p>
    <div class="row"><button class="btn primary" value="ok">Enregistrer</button><button class="btn" value="cancel" formnovalidate>Annuler</button></div></form>`;
  d.showModal();
  d.onclose = () => {
    if (d.returnValue !== "ok") return;
    const f = new FormData($("#dlg-form"));
    const data = { name: f.get("name").trim(), keywords: parseKeywords(f.get("kw")) };
    if (!data.keywords.length) return;
    if (t.id) Object.assign(state.topics.find((x) => x.id === t.id), data);
    else state.topics.push({ id: uid(), createdAt: Date.now(), lastSeen: 0, ...data });
    save(); toast("Sujet suivi 🔭"); render();
  };
}
function openNoteDialog(pin) {
  const d = $("#dlg");
  d.innerHTML = `<form class="form" method="dialog" id="dlg-form"><div class="kicker">Note personnelle</div>
    <label>${esc(pin.title)}<textarea name="note" rows="3">${esc(pin.note || "")}</textarea></label>
    <div class="row"><button class="btn primary" value="ok">Enregistrer</button><button class="btn" value="cancel" formnovalidate>Annuler</button></div></form>`;
  d.showModal();
  d.onclose = () => { if (d.returnValue === "ok") { pin.note = new FormData($("#dlg-form")).get("note").trim(); save(); render(); } };
}

// ---------- événements ----------
app.addEventListener("click", (e) => {
  const b = e.target.closest("button, [data-go]");
  if (!b) return;
  const card = b.closest("[data-link]");
  if (b.dataset.go) { location.hash = b.dataset.go; return; }
  if (b.dataset.cat) { currentCat = b.dataset.cat; render(); return; }
  if (b.dataset.act === "pin" && card) {
    const link = card.dataset.link;
    if (isPinned(link)) { state.pins = state.pins.filter((p) => p.link !== link); toast("Épingle retirée"); }
    else { const i = findItem(link); state.pins.push({ id: i.id, title: i.title, link: i.link, source: i.source, excerpt: i.excerpt, image: i.image || "", ts: i.ts, catLabel: i.catLabel || "", pinnedAt: Date.now(), note: "" }); toast("Épinglé 📌"); }
    save(); render(); return;
  }
  if (b.dataset.act === "follow" && card) { const i = findItem(card.dataset.link); openTopicDialog({ name: i.title.slice(0, 60), keywords: suggestKeywords(i.title) }); return; }
  if (b.dataset.act === "note" && card) { openNoteDialog(state.pins.find((p) => p.link === card.dataset.link)); return; }
  if (b.dataset.topicdel) { if (confirm("Arrêter de suivre ce sujet ?")) { state.topics = state.topics.filter((t) => t.id !== b.dataset.topicdel); save(); render(); } return; }
  if (b.dataset.topicedit) { openTopicDialog(state.topics.find((t) => t.id === b.dataset.topicedit)); return; }
  if (b.dataset.topicmore) { const t = state.topics.find((x) => x.id === b.dataset.topicmore); t.expanded = !t.expanded; save(); render(); return; }
  if (b.dataset.delcat) { state.customCats = state.customCats.filter((c) => c.id !== b.dataset.delcat); if (currentCat === "c:" + b.dataset.delcat) currentCat = "all"; save(); render(); return; }
  if (b.dataset.editcat) { const c = state.customCats.find((x) => x.id === b.dataset.editcat); const f = $("#cat-form").elements; f.cid.value = c.id; f.emoji.value = c.emoji || ""; f.label.value = c.label; f.kw.value = c.keywords.join(", "); f.label.focus(); return; }
  if (b.id === "export") {
    const blob = new Blob([JSON.stringify({ app: "infos-quotidiennes", version: 1, exportedAt: new Date().toISOString(), ...state }, null, 2)], { type: "application/json" });
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: `percolateur-${new Date().toISOString().slice(0, 10)}.json` });
    a.click(); URL.revokeObjectURL(a.href); return;
  }
  if (b.id === "reset") { if (confirm("Effacer épingles, suivis et catégories de ce navigateur ?")) { state = { ...defaults }; save(); render(); } return; }
  if (b.id === "install" && deferredPrompt) { deferredPrompt.prompt(); deferredPrompt = null; b.hidden = true; }
});
app.addEventListener("input", (e) => {
  if (e.target.id === "q") { query = e.target.value; const pos = e.target.selectionStart; render().then(() => { const q = $("#q"); if (q) { q.focus(); q.setSelectionRange(pos, pos); } }); }
});
app.addEventListener("change", async (e) => {
  const t = e.target;
  if (t.dataset.togglecat) { state.hiddenCats = t.checked ? state.hiddenCats.filter((c) => c !== t.dataset.togglecat) : [...state.hiddenCats, t.dataset.togglecat]; save(); }
  if (t.name === "theme") { state.theme = t.value; save(); if (t.value === "auto") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t.value; }
  if (t.id === "import" && t.files[0]) {
    try {
      const data = JSON.parse(await t.files[0].text());
      if (data.app !== "infos-quotidiennes") throw new Error();
      // fusion : on ajoute sans écraser l'existant
      const byLink = new Map(state.pins.map((p) => [p.link, p])); (data.pins || []).forEach((p) => byLink.has(p.link) || byLink.set(p.link, p));
      const byId = (arr, inc) => { const m = new Map(arr.map((x) => [x.id, x])); (inc || []).forEach((x) => m.has(x.id) || m.set(x.id, x)); return [...m.values()]; };
      state = { ...state, pins: [...byLink.values()], topics: byId(state.topics, data.topics), customCats: byId(state.customCats, data.customCats) };
      save(); toast("Import terminé ✅"); render();
    } catch { toast("Fichier non reconnu"); }
  }
});
app.addEventListener("submit", (e) => {
  const f = e.target;
  if (f.id === "topic-form") {
    e.preventDefault();
    const el = f.elements; const kws = parseKeywords(el.kw.value); if (!kws.length) return;
    state.topics.push({ id: uid(), name: el.name.value.trim(), keywords: kws, createdAt: Date.now(), lastSeen: 0 });
    save(); toast("Sujet suivi 🔭"); render();
  }
  if (f.id === "cat-form") {
    e.preventDefault();
    const el = f.elements;
    const data = { label: el.label.value.trim(), emoji: el.emoji.value.trim(), keywords: parseKeywords(el.kw.value) };
    if (!data.keywords.length) return;
    if (el.cid.value) Object.assign(state.customCats.find((c) => c.id === el.cid.value), data);
    else state.customCats.push({ id: uid(), ...data });
    save(); toast("Catégorie enregistrée 🏷️"); render();
  }
});
window.addEventListener("hashchange", () => { render(); app.focus({ preventScroll: true }); window.scrollTo(0, 0); });
$("#refresh").addEventListener("click", async () => { await loadEdition(); archives.clear(); render(); updateHeader(); updateBadges(); toast(loadError ? "Hors ligne : édition en cache" : "Édition à jour"); });

// ---------- installation PWA ----------
let deferredPrompt = null;
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferredPrompt = e; setupInstall(); });
function setupInstall() { const b = $("#install"); if (b) b.hidden = !deferredPrompt; }

function updateHeader() {
  $("#edition-date").textContent = edition ? `Édition du ${fmtDay(edition.date)}` : loadError ? "Hors ligne" : "Chargement…";
}

// ---------- démarrage ----------
(async function start() {
  render();
  await loadEdition();
  updateHeader(); updateBadges(); render();
  // « nouveaux depuis la dernière visite » : on mémorise l'heure de visite au départ
  addEventListener("pagehide", () => { state.lastVisit = Date.now(); save(); });
  if ("serviceWorker" in navigator && location.protocol !== "file:") navigator.serviceWorker.register("sw.js").catch(() => {});
})();
