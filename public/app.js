// Percolateur : application cliente (aucune dépendance, aucune donnée envoyée à un serveur)
import { jeuView, setupJeu } from "./jeu.js";
const STORE_KEY = "iq:v1";
const HISTORY_DAYS = 30;
const $ = (s, el = document) => el.querySelector(s);
const app = $("#app");

// ---------- état local ----------
const defaults = { pins: [], topics: [], customCats: [], hiddenCats: [], theme: "auto", lastVisit: 0, read: [], prio: {}, limitAll: 40, limitCat: 10 };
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
const fmtWhen = (ts) => { const d = new Date(ts), t = new Date(); return d.toDateString() === t.toDateString() ? fmtTime(ts) : d.toLocaleDateString("fr-FR", { day: "numeric", month: "short" }) + " " + fmtTime(ts); };
const safeUrl = (u = "") => (/^https?:\/\//i.test(u) ? u : "#");
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("show"), 2200); }

// Mots-clés : "inflation, taux BCE, -football" -> au moins un mot positif, aucun négatif
function parseKeywords(str) { return str.split(",").map((k) => k.trim()).filter(Boolean); }
const storyText = (s) => `${s.title} ${s.chapo || ""} ${(s.points || []).join(" ")} ${(s.sources || []).map((x) => x.title).join(" ")}`;
function matcher(keywords) {
  const pos = [], neg = [];
  for (const k of keywords) (k.startsWith("-") ? neg : pos).push(norm(k.replace(/^-/, "")).trim());
  const re = (k) => new RegExp(`(^|[^a-z0-9])${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}${k.length <= 3 ? "([^a-z0-9]|$)" : ""}`, "i");
  const P = pos.filter(Boolean).map(re), N = neg.filter(Boolean).map(re);
  return (s) => { const t = norm(storyText(s)); return P.some((r) => r.test(t)) && !N.some((r) => r.test(t)); };
}
const STOP = new Set("avec dans pour plus mais sans sous entre apres avant contre selon depuis leur leurs elle elles nous vous sont etait etre avoir fait faire cette celui celle ceux comme tout tous toute toutes quand dont donc encore aussi tres bien meme alors deux trois face vers chez lors fois ainsi direct video".split(" "));
function suggestKeywords(title) { return [...new Set(norm(title).split(/[^a-z0-9]+/).filter((w) => w.length >= 5 && !STOP.has(w)))].slice(0, 3); }

// ---------- données ----------
let edition = null, daysIndex = [], archives = new Map(), loadError = null;
async function getJSON(url) { const r = await fetch(url, { cache: "no-cache" }); if (!r.ok) throw new Error(r.status); return r.json(); }
const catLabel = (id) => edition?.categories.find((c) => c.id === id)?.label || "";

// format unique côté client, quelle que soit l'origine (édition, archive, ancienne version)
function toStory(x) {
  if (!x) return null;
  if (x.summary) return { id: x.id, cat: x.cat, cats: x.cats || [x.cat], ts: x.ts, image: x.image || "", sources: x.sources, ...x.summary };
  if (x.sources) return { points: [], context: "", ...x };
  // ancien format « article »
  return { id: x.id, cat: x.cat, ts: x.ts, image: x.image || "", title: x.title, chapo: x.excerpt || "", points: [], context: "", ai: false, sources: [{ name: x.source, title: x.title, link: x.link }], pinnedAt: x.pinnedAt, note: x.note };
}
async function loadEdition() {
  try {
    [edition, { days: daysIndex }] = await Promise.all([getJSON("data/latest.json"), getJSON("data/index.json")]);
    if (!edition.stories) { // ancienne édition : on convertit
      edition.stories = edition.categories.flatMap((c) => c.items.map((i) => toStory({ ...i, cat: c.id })));
      edition.categories = edition.categories.map((c) => ({ ...c, stories: c.items.map((i) => i.id) }));
      edition.coffee = (edition.coffee || []).map((t) => t.id);
    } else edition.stories = edition.stories.map(toStory);
    edition.byId = new Map(edition.stories.map((s) => [s.id, s]));
    loadError = null;
  } catch (e) { loadError = e; }
}
async function loadArchives() {
  const want = daysIndex.slice(0, HISTORY_DAYS).filter((d) => !archives.has(d));
  await Promise.all(want.map(async (d) => {
    try { const a = await getJSON(`data/archive/${d}.json`); archives.set(d, (a.stories || a.items || []).map(toStory)); } catch { archives.set(d, []); }
  }));
}
// priorités : mots-clés par rubrique (réglables), qui font remonter les sujets en tête
const prioKeywords = (catId) => state.prio[catId] ?? edition?.categories.find((c) => c.id === catId)?.priority ?? [];
const prioCache = new Map();
function isPrio(s) {
  return (s.cats || [s.cat]).some((c) => {
    const kw = prioKeywords(c); if (!kw.length) return false;
    const key = c + "|" + kw.join(",");
    if (!prioCache.has(key)) prioCache.set(key, matcher(kw));
    return prioCache.get(key)(s);
  });
}
function score(s) {
  const hours = (Date.now() - (s.ts || 0)) / 36e5;
  return (isPrio(s) ? 1000 : 0) + Math.min(3, (s.sources?.length || 1) - 1) * 200 + ((s.cats || []).includes("une") ? 150 : 0) - hours * 8;
}
const byScore = (list) => list.slice().sort((a, b) => score(b) - score(a));
const todayStories = () => byScore((edition?.stories || []).filter((s) => !(s.cats || [s.cat]).every((c) => state.hiddenCats.includes(c))));
function categoryList() {
  const base = (edition?.categories || []).filter((c) => !state.hiddenCats.includes(c.id)).map((c) => ({ id: c.id, label: c.label, emoji: c.emoji, stories: byScore(c.stories.map((id) => edition.byId.get(id)).filter(Boolean)) }));
  const custom = state.customCats.map((c) => ({ id: "c:" + c.id, label: c.label, emoji: c.emoji || "🏷️", stories: byScore((edition?.stories || []).filter(matcher(c.keywords))) }));
  return [...base, ...custom];
}
function findStory(id) {
  return edition?.byId.get(id) || toStory(state.pins.find((p) => p.id === id)) || [...archives.values()].flat().find((s) => s.id === id) || null;
}

// ---------- rendu ----------
const isPinned = (id) => state.pins.some((p) => p.id === id);
const isRead = (id) => state.read.includes(id);
const srcNames = (s) => [...new Set((s.sources || []).map((x) => x.name))].join(" · ");
function cardHTML(s, { showCat = true, note = false } = {}) {
  const pinned = isPinned(s.id);
  const pin = state.pins.find((p) => p.id === s.id);
  return `<article class="card item ${isRead(s.id) ? "is-read" : ""}" data-id="${esc(s.id)}">
    <a class="item-body" href="#/lire/${esc(s.id)}">
      ${s.image ? `<img class="thumb" src="${esc(safeUrl(s.image))}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ""}
      <h3>${esc(s.title)}</h3>
      <div class="meta">${isPrio(s) ? `<span class="prio">★ Priorité</span>` : ""}${showCat && catLabel(s.cat) ? `<span class="tagc">${esc(catLabel(s.cat))}</span>` : ""}<span>${esc(srcNames(s))}</span>${s.ts ? `<span>${fmtWhen(s.ts)}</span>` : ""}${s.points?.length ? `<span class="pts">${s.points.length} points clés</span>` : ""}</div>
      ${s.chapo ? `<p>${esc(s.chapo)}</p>` : ""}
    </a>
    <div class="actions">
      <button class="act" data-act="pin" aria-pressed="${pinned}" title="${pinned ? "Retirer des épingles" : "Épingler"}" aria-label="Épingler">📌</button>
      <button class="act" data-act="follow" title="Suivre ce sujet" aria-label="Suivre ce sujet">🔭</button>
      ${note ? `<button class="act" data-act="note" title="Ajouter une note" aria-label="Note">✏️</button>` : ""}
    </div>
    ${note && pin?.note ? `<div class="note">📝 ${esc(pin.note)}</div>` : ""}
  </article>`;
}

// ---------- vues ----------
let currentCat = "all", query = "", shown = 0;
const views = {
  jeu: jeuView,
  jour() {
    if (!edition) return emptyData();
    const cats = categoryList();
    let list = currentCat === "all" ? todayStories() : cats.find((c) => c.id === currentCat)?.stories || [];
    if (query) { const q = norm(query); list = list.filter((s) => norm(storyText(s)).includes(q)); }
    const step = currentCat === "all" ? state.limitAll : state.limitCat;
    const limit = Math.max(step, shown);
    const total = list.length;
    list = list.slice(0, limit);
    const fresh = state.lastVisit ? todayStories().filter((s) => s.ts > state.lastVisit).length : 0;
    const coffee = (edition.coffee || []).map((id) => edition.byId.get(id)).filter(Boolean);
    return `
      <section class="section">
        <div class="section-head"><div><div class="kicker">Devant la machine à café</div><h2>Ce dont tout le monde parle</h2></div></div>
        <div class="card coffee"><ol>${coffee.map((s) => `<li>
          <a class="coffee-link" href="#/lire/${esc(s.id)}"><h3>${esc(s.title)}</h3>${s.chapo ? `<p>${esc(s.chapo)}</p>` : ""}</a>
          ${s.sources.length > 1 ? `<span class="hot" title="Sujet traité par ${s.sources.length} rédactions">🔥 ${s.sources.length}</span>` : "<span></span>"}
        </li>`).join("")}</ol></div>
      </section>
      <section class="section">
        <div class="section-head"><div><div class="kicker">L'essentiel</div><h2>Tous les sujets du jour</h2></div>${fresh ? `<span class="muted small">${fresh} nouveau${fresh > 1 ? "x" : ""} depuis votre dernière visite</span>` : ""}</div>
        <div class="toolbar"><input class="search" id="q" type="search" placeholder="Rechercher dans l'édition…" value="${esc(query)}" aria-label="Rechercher"></div>
        <div class="chips" role="toolbar" aria-label="Catégories">
          <button class="chip" data-cat="all" aria-pressed="${currentCat === "all"}">Tout</button>
          ${cats.map((c) => `<button class="chip" data-cat="${esc(c.id)}" aria-pressed="${currentCat === c.id}">${esc(c.emoji || "")} ${esc(c.label)}<span class="n">${c.stories.length}</span></button>`).join("")}
          <button class="chip" data-go="#/reglages" title="Ajouter une catégorie">＋</button>
        </div>
        <div class="items">${list.length ? list.map((s) => cardHTML(s, { showCat: currentCat === "all" || currentCat.startsWith("c:") })).join("") : `<div class="card empty"><span class="big">🔍</span>Aucun sujet ${query ? "pour cette recherche" : "dans cette catégorie aujourd'hui"}.</div>`}</div>
        ${total > list.length ? `<div class="more"><button class="btn" data-more="${step}">Voir plus (${total - list.length} autres sujets)</button></div>` : ""}
        ${edition.ai ? "" : `<p class="muted small">Résumés détaillés non activés : les textes affichés sont les chapôs fournis par les éditeurs.</p>`}
      </section>`;
  },

  lire(id) {
    const s = findStory(id);
    if (!s) return `<div class="card empty"><span class="big">🗞️</span>Ce sujet n'est plus disponible.<br><a class="btn" href="#/jour">Retour à l'édition</a></div>`;
    if (!isRead(id)) { state.read = [id, ...state.read].slice(0, 500); save(); }
    const pinned = isPinned(s.id);
    const pin = state.pins.find((p) => p.id === s.id);
    return `<article class="reader">
      <div class="reader-bar"><button class="btn ghost" data-back>← Retour</button>
        <div class="row"><button class="act" data-act="pin" data-sid="${esc(s.id)}" aria-pressed="${pinned}" title="Épingler" aria-label="Épingler">📌</button><button class="act" data-act="follow" data-sid="${esc(s.id)}" title="Suivre ce sujet" aria-label="Suivre ce sujet">🔭</button>${pinned ? `<button class="act" data-act="note" data-sid="${esc(s.id)}" title="Note" aria-label="Note">✏️</button>` : ""}</div></div>
      ${catLabel(s.cat) ? `<div class="kicker">${esc(catLabel(s.cat))}</div>` : ""}
      <h2 class="reader-title">${esc(s.title)}</h2>
      <div class="meta muted small">${s.ts ? fmtWhen(s.ts) : ""} · ${s.sources.length} source${s.sources.length > 1 ? "s" : ""}</div>
      ${s.image ? `<img class="reader-img" src="${esc(safeUrl(s.image))}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ""}
      ${s.chapo ? `<p class="lead">${esc(s.chapo)}</p>` : ""}
      ${s.points?.length ? `<h3 class="reader-h">À retenir</h3><ul class="keypoints">${s.points.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>` : ""}
      ${s.context ? `<h3 class="reader-h">Pour comprendre</h3><p>${esc(s.context)}</p>` : ""}
      ${pin?.note ? `<div class="note">📝 ${esc(pin.note)}</div>` : ""}
      <footer class="reader-src">
        <div class="muted small">${s.ai ? "Fiche rédigée automatiquement à partir des articles ci-dessous." : "Texte : chapô fourni par l'éditeur (résumés détaillés non activés)."}</div>
        <div class="srcs">${s.sources.map((x) => `<a class="chip-link" href="${esc(safeUrl(x.link))}" target="_blank" rel="noopener" title="${esc(x.title)}">${esc(x.name)} ↗</a>`).join("")}</div>
      </footer>
    </article>`;
  },

  epingles() {
    if (!state.pins.length) return `<div class="card empty"><span class="big">📌</span>Aucune épingle pour l'instant.<br>Touchez 📌 sur un sujet pour le garder ici et le relire, même hors ligne.</div>`;
    const pins = state.pins.map(toStory).sort((a, b) => b.pinnedAt - a.pinnedAt);
    return `<section class="section"><div class="section-head"><div><div class="kicker">À garder</div><h2>Mes épingles</h2></div><span class="muted small">${pins.length} sujet${pins.length > 1 ? "s" : ""}</span></div>
      <div class="items">${pins.map((p) => cardHTML(p, { note: true })).join("")}</div></section>`;
  },

  suivis() {
    const form = `<form class="card form" id="topic-form">
      <div class="kicker">Nouveau suivi</div>
      <label>Nom du sujet<input name="name" required placeholder="Ex. : Réforme des retraites"></label>
      <label>Mots-clés (séparés par des virgules, « - » pour exclure)<input name="kw" required placeholder="retraites, âge légal, -football"></label>
      <div class="row"><button class="btn primary">Suivre ce sujet</button><span class="muted small">Recherche dans les ${HISTORY_DAYS} derniers jours, puis à chaque édition.</span></div>
    </form>`;
    if (!state.topics.length) return `<section class="section"><div class="section-head"><div><div class="kicker">Dans la durée</div><h2>Sujets suivis</h2></div></div>
      <div class="card empty"><span class="big">🔭</span>Suivez l'évolution d'une affaire, d'une réforme ou d'un conflit : chaque nouveau développement apparaît sur sa frise chronologique.</div><br>${form}</section>`;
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
    const f = c.featured;
    return `
      ${f ? `<section class="section card feat">${f.image ? `<img src="${esc(safeUrl(f.image))}" alt="" loading="lazy">` : ""}<div class="body">
        <div class="kicker">${esc(f.label || "Article du jour")}</div><h3>${esc(f.title)}</h3>
        ${f.extract.split("\n").filter(Boolean).map((para) => `<p>${esc(para)}</p>`).join("")}
        ${f.points?.length ? `<h4 class="reader-h">À retenir</h4><ul class="keypoints">${f.points.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>` : ""}
        ${f.fun ? `<p class="fun">💡 ${esc(f.fun)}</p>` : ""}
        <div class="muted small">Source : <a href="${esc(safeUrl(f.link))}" target="_blank" rel="noopener">Wikipédia, « ${esc(f.title)} »</a>${f.ai ? ", points clés résumés automatiquement" : ""}.</div>
      </div></section>` : ""}
      ${c.onThisDay?.length ? `<section class="section"><div class="section-head"><div><div class="kicker">Éphéméride</div><h2>Un ${esc(fmtDay(edition.date).split(" ").slice(1).join(" "))}…</h2></div></div>
        <div class="card"><ul class="ephem">${c.onThisDay.map((e) => `<li><b>${esc(e.year)}</b><div>${esc(e.text)}
          ${e.detail ? `<details><summary>${esc(e.about || "En savoir plus")}</summary><p>${esc(e.detail)}</p><div class="muted small">Source : <a href="${esc(safeUrl(e.link))}" target="_blank" rel="noopener">Wikipédia</a></div></details>` : ""}</div></li>`).join("")}</ul></div></section>` : ""}
      ${c.mostRead?.length ? `<section class="section"><div class="section-head"><div><div class="kicker">Curiosité</div><h2>Ce que la France a lu hier sur Wikipédia</h2></div></div>
        <div class="card"><ul class="list">${c.mostRead.map((a) => `<li><details class="grow"><summary><b>${esc(a.title)}</b> <span class="muted small">${esc(a.description)}</span></summary>${a.extract ? `<p>${esc(a.extract)}</p>` : ""}<div class="muted small">Source : <a href="${esc(safeUrl(a.link))}" target="_blank" rel="noopener">Wikipédia</a></div></details></li>`).join("")}</ul></div></section>` : ""}
      ${!f && !c.onThisDay?.length ? `<div class="card empty"><span class="big">🎓</span>La rubrique culture n'a pas pu être chargée aujourd'hui.</div>` : ""}
      <p class="muted small">${esc(c.attribution)}</p>`;
  },

  reglages() {
    const cats = edition?.categories || [];
    return `
      <section class="section"><div class="section-head"><div><div class="kicker">Personnaliser</div><h2>Mes catégories</h2></div></div>
        <div class="card">
          <ul class="list">
            ${state.customCats.map((c) => `<li><span>${esc(c.emoji || "🏷️")}</span><div class="grow"><b>${esc(c.label)}</b><div class="muted small">${esc(c.keywords.join(", "))}</div></div><button class="btn" data-editcat="${c.id}">Modifier</button><button class="btn danger" data-delcat="${c.id}" aria-label="Supprimer">✕</button></li>`).join("") || `<li class="muted small">Aucune catégorie personnelle. Créez-en une à partir de mots-clés : elle filtrera tous les sujets du jour.</li>`}
          </ul>
          <form class="form" id="cat-form" style="border-top:1px solid var(--line)">
            <input type="hidden" name="cid">
            <div class="row"><label style="width:80px">Icône<input name="emoji" maxlength="2" placeholder="⚽"></label><label style="flex:1">Nom<input name="label" required placeholder="Ex. : Sport, Climat, Ma région…"></label></div>
            <label>Mots-clés (virgules, « - » pour exclure)<input name="kw" required placeholder="climat, GIEC, canicule, sécheresse"></label>
            <p class="muted small" style="margin:0">Chaque mot-clé est un mot ou une courte expression cherchée telle quelle dans les sujets du jour. Écrivez « Bagneux, 92220 » plutôt qu'une phrase. La catégorie ne trie que les sujets déjà collectés : pour un thème que les journaux nationaux couvrent peu, demandez une nouvelle source.</p>
            <div class="row"><button class="btn primary">Enregistrer la catégorie</button></div>
          </form>
        </div>
      </section>
      <section class="section"><div class="section-head"><div><div class="kicker">Ce qui m'intéresse</div><h2>Mes priorités</h2></div></div>
        <form class="card form" id="prio-form">
          <p class="muted small" style="margin:0">Les sujets qui contiennent ces mots-clés remontent en tête, avec une étoile ★. Séparez-les par des virgules.</p>
          ${cats.filter((c) => c.id !== "une").map((c) => `<label>${esc(c.emoji || "")} ${esc(c.label)}<textarea name="p_${esc(c.id)}" rows="2">${esc(prioKeywords(c.id).join(", "))}</textarea></label>${state.prio[c.id] ? `<button type="button" class="btn ghost small" data-prioreset="${esc(c.id)}">Rétablir les priorités par défaut</button>` : ""}`).join("")}
          <div class="row"><label style="flex:1">Sujets affichés dans « Tout »<input name="limitAll" type="number" min="5" max="500" value="${state.limitAll}"></label><label style="flex:1">Sujets par rubrique<input name="limitCat" type="number" min="3" max="200" value="${state.limitCat}"></label></div>
          <div class="row"><button class="btn primary">Enregistrer</button></div>
        </form>
      </section>
      <section class="section"><div class="section-head"><div><div class="kicker">Sources</div><h2>Rubriques affichées</h2></div></div>
        <div class="card"><ul class="list">${cats.map((c) => `<li><label class="switch grow"><input type="checkbox" data-togglecat="${esc(c.id)}" ${state.hiddenCats.includes(c.id) ? "" : "checked"}> ${esc(c.emoji || "")} ${esc(c.label)}</label><span class="muted small">${c.stories.length} sujets</span></li>`).join("")}</ul></div>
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
      <p class="muted small">${edition?.ai ? `Fiches rédigées automatiquement par ${esc(edition.ai.provider || "IA")} (${esc(edition.ai.model)}) à partir des articles des éditeurs, toujours cités en bas de chaque fiche.` : "Fiches détaillées non activées : ajoutez une clé API Gemini ou Claude au dépôt (voir le README)."} ${edition ? `Édition générée le ${new Date(edition.generatedAt).toLocaleString("fr-FR")}.` : ""}</p>`;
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
    <div class="topic-head"><h3>${esc(t.name)}</h3><span class="muted small">${total} sujet${total > 1 ? "s" : ""} / ${days.length} j</span>
      <button class="act" data-topicedit="${t.id}" title="Modifier" aria-label="Modifier">✏️</button><button class="act" data-topicdel="${t.id}" title="Arrêter le suivi" aria-label="Supprimer">✕</button></div>
    <div class="kw">${t.keywords.map((k) => `<span>${esc(k)}</span>`).join("")}</div>
    <div class="spark" title="Sujets par jour, du plus ancien au plus récent">${byDay.slice().reverse().map((x) => `<i class="${x.items.length ? "" : "zero"}" style="height:${Math.round((x.items.length / max) * 100)}%" title="${fmtShortDay(x.d)} : ${x.items.length}"></i>`).join("")}</div>
    ${shown.length ? `<ul class="timeline">${shown.map((x) => `<li class="day">${esc(fmtShortDay(x.d))} · ${x.items.length}</li>${x.items.slice(0, 5).map((s) => `<li class="ev">${s.ts > seen ? `<span class="new-dot">NOUVEAU</span>` : ""}<a href="#/lire/${esc(s.id)}">${esc(s.title)}</a>${s.chapo ? `<div class="muted small">${esc(s.chapo)}</div>` : ""}</li>`).join("")}`).join("")}</ul>
      ${withItems.length > 4 ? `<button class="btn" data-topicmore="${t.id}" style="margin-top:10px">${t.expanded ? "Réduire" : `Voir toute la frise (${withItems.length} jours)`}</button>` : ""}` : `<p class="muted small">Aucun sujet ne correspond encore. Le suivi se mettra à jour avec les prochaines éditions.</p>`}
  </article>`;
}
function emptyData() {
  return `<div class="card empty"><span class="big">🗞️</span>${loadError ? "Impossible de charger l'édition du jour. Vérifiez votre connexion : la dernière édition consultée reste disponible hors ligne." : `<div class="skeleton"></div><br><div class="skeleton"></div>`}</div>`;
}

// ---------- navigation ----------
function route() { const [v, arg] = (location.hash.replace(/^#\//, "") || "jour").split("/"); return { v: views[v] ? v : "jour", arg: arg ? decodeURIComponent(arg) : "" }; }
let lastListHash = "#/jour", lastScroll = 0;
async function render() {
  const { v, arg } = route();
  document.querySelectorAll(".tabs a").forEach((a) => a.classList.toggle("active", a.dataset.view === (v === "lire" ? "" : v)));
  app.innerHTML = views[v](arg);
  if (v === "lire" && !findStory(arg) && daysIndex.length) { await loadArchives(); if (route().v === "lire") app.innerHTML = views.lire(arg); }
  if (v === "suivis" && state.topics.length && daysIndex.slice(0, HISTORY_DAYS).some((d) => !archives.has(d))) {
    await loadArchives();
    if (route().v === "suivis") app.innerHTML = views.suivis();
  }
  if (v === "suivis") { setTimeout(() => { state.topics.forEach((t) => (t.lastSeen = Date.now())); save(); }, 4000); }
  if (v === "reglages") setupInstall();
  if (v === "jeu") setupJeu(app); else document.body.classList.remove("jeu-typing");
}
function updateBadges() {
  $("#badge-pins").textContent = state.pins.length || "";
  const today = edition?.stories || [];
  const n = state.topics.reduce((acc, t) => acc + today.filter((s) => s.ts > (t.lastSeen || 0)).filter(matcher(t.keywords)).length, 0);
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
    const f = $("#dlg-form").elements;
    const data = { name: f.name.value.trim(), keywords: parseKeywords(f.kw.value) };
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
  d.onclose = () => { if (d.returnValue === "ok") { pin.note = $("#dlg-form").elements.note.value.trim(); save(); render(); } };
}
function togglePin(id) {
  if (isPinned(id)) { state.pins = state.pins.filter((p) => p.id !== id); toast("Épingle retirée"); }
  else { const s = findStory(id); if (!s) return; state.pins.push({ ...s, pinnedAt: Date.now(), note: "" }); toast("Épinglé 📌"); }
  save(); render();
}

// ---------- événements ----------
app.addEventListener("click", (e) => {
  const b = e.target.closest("button, [data-go]");
  if (!b) return;
  const id = b.dataset.sid || b.closest("[data-id]")?.dataset.id;
  if (b.dataset.go) { location.hash = b.dataset.go; return; }
  if (b.hasAttribute("data-back")) { if (sessionStorage.navDepth === "1") history.back(); else location.hash = lastListHash; return; }
  if (b.dataset.cat) { currentCat = b.dataset.cat; shown = 0; render(); return; }
  if (b.dataset.more) { const y = scrollY; shown = Math.max(shown, +b.dataset.more) + +b.dataset.more; render().then(() => scrollTo(0, y)); return; }
  if (b.dataset.prioreset) { delete state.prio[b.dataset.prioreset]; save(); render(); toast("Priorités par défaut rétablies"); return; }
  if (b.dataset.act === "pin" && id) { togglePin(id); return; }
  if (b.dataset.act === "follow" && id) { const s = findStory(id); openTopicDialog({ name: s.title.slice(0, 60), keywords: suggestKeywords(s.title) }); return; }
  if (b.dataset.act === "note" && id) { openNoteDialog(state.pins.find((p) => p.id === id)); return; }
  if (b.dataset.topicdel) { if (confirm("Arrêter de suivre ce sujet ?")) { state.topics = state.topics.filter((t) => t.id !== b.dataset.topicdel); save(); render(); } return; }
  if (b.dataset.topicedit) { openTopicDialog(state.topics.find((t) => t.id === b.dataset.topicedit)); return; }
  if (b.dataset.topicmore) { const t = state.topics.find((x) => x.id === b.dataset.topicmore); t.expanded = !t.expanded; save(); render(); return; }
  if (b.dataset.delcat) { state.customCats = state.customCats.filter((c) => c.id !== b.dataset.delcat); if (currentCat === "c:" + b.dataset.delcat) currentCat = "all"; save(); render(); return; }
  if (b.dataset.editcat) { const c = state.customCats.find((x) => x.id === b.dataset.editcat); const f = $("#cat-form").elements; f.cid.value = c.id; f.emoji.value = c.emoji || ""; f.label.value = c.label; f.kw.value = c.keywords.join(", "); f.label.focus(); return; }
  if (b.id === "export") {
    const { read, ...rest } = state;
    const blob = new Blob([JSON.stringify({ app: "infos-quotidiennes", version: 2, exportedAt: new Date().toISOString(), ...rest }, null, 2)], { type: "application/json" });
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: `percolateur-${new Date().toISOString().slice(0, 10)}.json` });
    a.click(); URL.revokeObjectURL(a.href); return;
  }
  if (b.id === "reset") { if (confirm("Effacer épingles, suivis et catégories de ce navigateur ?")) { state = { ...defaults }; save(); render(); } return; }
  if (b.id === "install" && deferredPrompt) { deferredPrompt.prompt(); deferredPrompt = null; b.hidden = true; }
});
app.addEventListener("input", (e) => {
  if (e.target.id === "q") { query = e.target.value; shown = 0; const pos = e.target.selectionStart; render().then(() => { const q = $("#q"); if (q) { q.focus(); q.setSelectionRange(pos, pos); } }); }
});
app.addEventListener("change", async (e) => {
  const t = e.target;
  if (t.dataset.togglecat) { state.hiddenCats = t.checked ? state.hiddenCats.filter((c) => c !== t.dataset.togglecat) : [...state.hiddenCats, t.dataset.togglecat]; save(); }
  if (t.name === "theme") { state.theme = t.value; save(); if (t.value === "auto") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t.value; }
  if (t.id === "import" && t.files[0]) {
    try {
      const data = JSON.parse(await t.files[0].text());
      if (data.app !== "infos-quotidiennes") throw new Error();
      const byId = (arr, inc) => { const m = new Map(arr.map((x) => [x.id, x])); (inc || []).forEach((x) => m.has(x.id) || m.set(x.id, x)); return [...m.values()]; };
      state = { ...state, pins: byId(state.pins, (data.pins || []).map((p) => ({ ...toStory(p), pinnedAt: p.pinnedAt, note: p.note }))), topics: byId(state.topics, data.topics), customCats: byId(state.customCats, data.customCats) };
      save(); toast("Import terminé ✅"); render();
    } catch { toast("Fichier non reconnu"); }
  }
});
app.addEventListener("submit", (e) => {
  const f = e.target, el = f.elements;
  if (f.id === "topic-form") {
    e.preventDefault();
    const kws = parseKeywords(el.kw.value); if (!kws.length) return;
    state.topics.push({ id: uid(), name: el.name.value.trim(), keywords: kws, createdAt: Date.now(), lastSeen: 0 });
    save(); toast("Sujet suivi 🔭"); render();
  }
  if (f.id === "prio-form") {
    e.preventDefault();
    for (const c of edition?.categories || []) {
      const field = el["p_" + c.id]; if (!field) continue;
      const kw = parseKeywords(field.value);
      const def = c.priority || [];
      if (kw.join(",") === def.join(",")) delete state.prio[c.id]; else state.prio[c.id] = kw;
    }
    state.limitAll = Math.max(5, +el.limitAll.value || 40);
    state.limitCat = Math.max(3, +el.limitCat.value || 10);
    prioCache.clear(); save(); toast("Priorités enregistrées ★"); render();
  }
  if (f.id === "cat-form") {
    e.preventDefault();
    const data = { label: el.label.value.trim(), emoji: el.emoji.value.trim(), keywords: parseKeywords(el.kw.value) };
    if (!data.keywords.length) return;
    if (el.cid.value) Object.assign(state.customCats.find((c) => c.id === el.cid.value), data);
    else state.customCats.push({ id: uid(), ...data });
    save();
    const n = (edition?.stories || []).filter(matcher(data.keywords)).length;
    const long = data.keywords.filter((k) => k.replace(/^-/, "").trim().split(/\s+/).length >= 4);
    toast(long.length ? `« ${long[0]} » est cherché mot pour mot : séparez plutôt les mots-clés par des virgules` : `Catégorie enregistrée 🏷️ ${n} sujet${n > 1 ? "s" : ""} aujourd'hui`);
    render();
  }
});
let prevRoute = route();
window.addEventListener("hashchange", () => {
  const r = route();
  if (r.v === "lire" && prevRoute.v !== "lire") { lastListHash = "#/" + prevRoute.v; lastScroll = scrollY; sessionStorage.navDepth = 1; }
  const backToList = prevRoute.v === "lire" && r.v !== "lire";
  prevRoute = r;
  render().then(() => { if (backToList) scrollTo(0, lastScroll); else { app.focus({ preventScroll: true }); scrollTo(0, 0); } });
});
// pas de bouton d'actualisation : l'édition est rechargée quand on revient sur l'appli après 15 minutes
let loadedAt = Date.now();
document.addEventListener("visibilitychange", async () => {
  if (document.visibilityState !== "visible") return;
  updateHeader();
  if (Date.now() - loadedAt < 15 * 60e3) return;
  loadedAt = Date.now();
  const before = edition?.generatedAt;
  await loadEdition();
  if (edition?.generatedAt !== before && route().v !== "lire" && route().v !== "jeu") { archives.clear(); render(); }
  updateHeader(); updateBadges();
});

// ---------- installation PWA ----------
let deferredPrompt = null;
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferredPrompt = e; setupInstall(); });
function setupInstall() { const b = $("#install"); if (b) b.hidden = !deferredPrompt; }

function updateHeader() {
  // la date affichée est celle du jour (horloge du téléphone) ; l'heure de l'édition est précisée à côté
  const today = localDay(), cap = (x) => x.charAt(0).toUpperCase() + x.slice(1);
  let txt = cap(fmtDay(today));
  if (edition) txt += edition.date === today ? ` · édition de ${fmtTime(edition.generatedAt)}` : ` · édition du ${fmtShortDay(edition.date)} ${fmtTime(edition.generatedAt)}, la suivante arrive bientôt`;
  else if (loadError) txt += " · hors ligne";
  $("#edition-date").textContent = txt;
  const f = fetes?.[today.slice(5)];
  $("#fete").hidden = !f;
  if (f) $("#fete").textContent = `🎉 Fête du jour : ${f}`;
}

// fête du jour : calendrier fixe (data.gouv.fr, Licence Ouverte), lu selon la date du téléphone
const localDay = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
let fetes = null;
getJSON("data/fetes.json").then((j) => { fetes = j.fetes; updateHeader(); }).catch(() => {});

// ---------- démarrage ----------
(async function start() {
  sessionStorage.navDepth = 0;
  render();
  await loadEdition();
  updateHeader(); updateBadges(); render();
  addEventListener("pagehide", () => { state.lastVisit = Date.now(); save(); });
  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    // nouvelle version installée : on recharge une fois pour l'afficher tout de suite
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => { if (hadController && !reloaded) { reloaded = true; location.reload(); } });
    navigator.serviceWorker.register("sw.js").then((r) => r.update()).catch(() => {});
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") navigator.serviceWorker.getRegistration().then((r) => r?.update()).catch(() => {}); });
  }
})();
