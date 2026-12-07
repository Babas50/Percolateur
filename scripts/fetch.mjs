// Collecte quotidienne : flux RSS + Wikipédia -> public/data/*.json
// Aucune dépendance obligatoire (Node 20+). Résumé IA optionnel si ANTHROPIC_API_KEY est défini.
import { readFile, writeFile, mkdir, readdir, unlink } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA = path.join(ROOT, "public", "data");
const ARCHIVE = path.join(DATA, "archive");
const KEEP_DAYS = 90; // historique conservé pour le suivi des sujets
const PER_CATEGORY = 30;
const MAX_AGE_H = 36; // âge max d'un article dans l'édition du jour
const EXCERPT_LEN = 220; // extrait court uniquement (droit des sources)
const UA = "Mozilla/5.0 (compatible; Percolateur/1.0; +https://github.com)";

const todayParis = () =>
  new Intl.DateTimeFormat("fr-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

// ---------- utilitaires texte ----------
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", laquo: "«", raquo: "»", hellip: "…", eacute: "é", egrave: "è", agrave: "à", ccedil: "ç", ecirc: "ê", ocirc: "ô", icirc: "î", ucirc: "û", mdash: "-", ndash: "-" };
function decode(s = "") {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m);
}
const stripTags = (s = "") => decode(decode(s).replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
function clip(s, n) {
  if (s.length <= n) return s;
  const cut = s.slice(0, n);
  return cut.slice(0, cut.lastIndexOf(" ") > n * 0.6 ? cut.lastIndexOf(" ") : n).trim() + "…";
}
const tag = (xml, name) => {
  const m = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i"));
  return m ? m[1] : "";
};
const attr = (xml, name, a) => {
  const m = xml.match(new RegExp(`<${name}\\b[^>]*\\b${a}=["']([^"']+)["']`, "i"));
  return m ? decode(m[1]) : "";
};
const idOf = (link) => createHash("sha1").update(link).digest("hex").slice(0, 12);

// ---------- RSS / Atom ----------
function parseFeed(xml, source) {
  const blocks = xml.match(/<item\b[\s\S]*?<\/item>/gi) || xml.match(/<entry\b[\s\S]*?<\/entry>/gi) || [];
  return blocks.map((b) => {
    const title = stripTags(tag(b, "title"));
    let link = stripTags(tag(b, "link")) || attr(b, "link", "href");
    const date = stripTags(tag(b, "pubDate") || tag(b, "published") || tag(b, "updated") || tag(b, "dc:date"));
    const desc = stripTags(tag(b, "description") || tag(b, "summary"));
    const image = attr(b, "media:content", "url") || attr(b, "media:thumbnail", "url") || attr(b, "enclosure", "url") || "";
    const ts = Date.parse(date) || Date.now();
    link = link.split("#")[0];
    return { id: idOf(link), title, link, source, excerpt: clip(desc, EXCERPT_LEN), image, ts };
  }).filter((i) => i.title && /^https?:\/\//.test(i.link));
}

async function get(url, as = "text") {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 20000);
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "*/*" }, signal: ctrl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return as === "json" ? r.json() : r.text();
  } finally {
    clearTimeout(t);
  }
}

// ---------- « machine à café » : sujets repris par plusieurs sources ----------
const STOP = new Set("avec dans pour plus mais sans sous entre après avant contre selon depuis leur leurs elle elles nous vous ils sont était être avoir fait faire cette celui celle ceux comme tout tous toute toutes quand quoi dont donc encore aussi très bien même alors deux trois premier première nouvelle nouveau nouveaux nouvelles face vers chez lors fois ainsi mois jour jours année ans semaine direct vidéo video photos info infos voici pourquoi comment quel quelle quels quelles texte selon apres heures".split(" "));
const norm = (s) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const tokens = (s) => new Set(norm(s).split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !STOP.has(w)));

function coffeeTopics(items, max = 6) {
  // regroupement glouton autour d'un titre « graine » (évite les chaînes A~B~C sans rapport)
  const toks = items.map((i) => tokens(i.title));
  const ext = items.map((i, k) => new Set([...toks[k], ...tokens(i.excerpt.slice(0, 120))]));
  const clusters = [];
  items.forEach((it, k) => {
    let best = null, bestScore = 0;
    for (const c of clusters) {
      if (c.g.some((x) => x.source === it.source)) continue;
      let common = 0;
      for (const w of ext[c.seed]) if (ext[k].has(w)) common++;
      let tcommon = 0;
      for (const w of toks[c.seed]) if (toks[k].has(w)) tcommon++;
      if (common >= 2 && tcommon >= 1 && common > bestScore) { best = c; bestScore = common; }
    }
    if (best) best.g.push(it); else clusters.push({ seed: k, g: [it] });
  });
  const groups = new Map(clusters.map((c, i) => [i, c.g]));
  const ranked = [...groups.values()]
    .map((g) => ({ g, sources: new Set(g.map((x) => x.source)).size }))
    .filter((x) => x.sources >= 2)
    .sort((a, b) => b.sources - a.sources || b.g.length - a.g.length);
  const topics = ranked.slice(0, max).map(({ g, sources }) => {
    const lead = g.slice().sort((a, b) => b.excerpt.length - a.excerpt.length)[0];
    const seen = new Set();
    return {
      id: lead.id,
      title: lead.title,
      excerpt: lead.excerpt,
      sources,
      links: g.filter((x) => !seen.has(x.link) && seen.add(x.link)).slice(0, 4).map((x) => ({ title: x.title, link: x.link, source: x.source })),
    };
  });
  // complément si peu de sujets communs : les premiers titres de la une
  for (const it of items) {
    if (topics.length >= max) break;
    if (topics.some((t) => t.links.some((l) => l.link === it.link))) continue;
    topics.push({ id: it.id, title: it.title, excerpt: it.excerpt, sources: 1, links: [{ title: it.title, link: it.link, source: it.source }] });
  }
  return topics;
}

// ---------- culture générale : Wikipédia (CC BY-SA) ----------
async function culture(dateStr) {
  const [y, m, d] = dateStr.split("-");
  const out = { featured: null, onThisDay: [], mostRead: [], attribution: "Wikipédia, licence CC BY-SA 4.0" };
  try {
    const f = await get(`https://api.wikimedia.org/feed/v1/wikipedia/fr/featured/${y}/${m}/${d}`, "json");
    if (f.tfa) out.featured = { title: f.tfa.normalizedtitle || f.tfa.title, extract: clip(f.tfa.extract || "", 600), link: f.tfa.content_urls?.desktop?.page, image: f.tfa.thumbnail?.source || "" };
    out.mostRead = (f.mostread?.articles || []).filter((a) => !/^(Spécial|Wikipédia):/.test(a.title)).slice(0, 5).map((a) => ({ title: a.normalizedtitle || a.title, description: a.description || "", link: a.content_urls?.desktop?.page }));
    if (f.onthisday?.length) out.onThisDay = pickEvents(f.onthisday);
  } catch (e) {
    console.warn("Wikipédia featured :", e.message);
  }
  if (!out.featured) {
    // Wikipédia FR ne publie pas d'« article du jour » dans ce flux : on choisit chaque jour un « Article de qualité »
    try {
      const api = "https://fr.wikipedia.org/w/api.php?action=query&format=json&list=categorymembers&cmnamespace=0&cmlimit=500&cmtitle=" + encodeURIComponent("Catégorie:Article de qualité");
      const list = (await get(api, "json")).query.categorymembers;
      const seed = [...dateStr].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
      const title = list[seed % list.length].title;
      const s = await get(`https://fr.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, "_"))}`, "json");
      out.featured = { title: s.title, extract: clip(s.extract || "", 600), link: s.content_urls?.desktop?.page, image: s.thumbnail?.source || "", label: "Article de qualité du jour" };
    } catch (e) {
      console.warn("Wikipédia article de qualité :", e.message);
    }
  }
  if (!out.onThisDay.length) {
    try {
      const o = await get(`https://api.wikimedia.org/feed/v1/wikipedia/fr/onthisday/selected/${m}/${d}`, "json");
      out.onThisDay = pickEvents(o.selected || []);
    } catch (e) {
      console.warn("Wikipédia onthisday :", e.message);
    }
  }
  return out;
}
function pickEvents(list) {
  const sorted = list.slice().sort((a, b) => b.year - a.year);
  const step = Math.max(1, Math.floor(sorted.length / 5));
  return sorted.filter((_, i) => i % step === 0).slice(0, 5).map((e) => ({ year: e.year, text: e.text, link: e.pages?.[0]?.content_urls?.desktop?.page || "" }));
}

// ---------- résumé optionnel via l'API Claude ----------
async function aiDigest(topics) {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  try {
    const { default: Anthropic } = await import("@anthropic-ai/sdk");
    const client = new Anthropic();
    const list = topics.map((t, i) => `${i + 1}. ${t.title} : ${t.excerpt}`).join("\n");
    const res = await client.beta.messages.create({
      model: process.env.CLAUDE_MODEL || "claude-opus-5-5",
      max_tokens: 2000,
      output_config: { effort: "low" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      messages: [{
        role: "user",
        content: `Voici les sujets d'actualité du jour (titres et chapôs de presse française).\nRédige en français 5 puces très courtes (une phrase chacune) résumant ce qu'il faut savoir aujourd'hui. N'ajoute aucun fait absent de la liste. Réponds uniquement avec les 5 lignes, chacune commençant par "- ".\n\n${list}`,
      }],
    });
    if (res.stop_reason === "refusal") return null;
    const text = res.content.filter((b) => b.type === "text").map((b) => b.text).join("\n");
    const bullets = text.split("\n").map((l) => l.replace(/^[-•*]\s*/, "").trim()).filter(Boolean).slice(0, 5);
    return bullets.length ? { bullets, model: res.model } : null;
  } catch (e) {
    console.warn("Résumé IA ignoré :", e.message);
    return null;
  }
}

// ---------- principal ----------
async function main() {
  const conf = JSON.parse(await readFile(process.env.SOURCES_FILE || path.join(ROOT, "sources.json"), "utf8"));
  const date = todayParis();
  const now = Date.now();
  const report = [];
  const categories = [];

  for (const cat of conf.categories) {
    const results = await Promise.allSettled(cat.feeds.map((f) => get(f.url).then((x) => parseFeed(x, f.name))));
    let items = [];
    results.forEach((r, i) => {
      const f = cat.feeds[i];
      if (r.status === "fulfilled") { items.push(...r.value); report.push(`ok   ${r.value.length.toString().padStart(3)}  ${f.url}`); }
      else report.push(`ERR  ${r.reason?.message}  ${f.url}`);
    });
    const seen = new Set();
    items = items
      .filter((i) => now - i.ts < MAX_AGE_H * 3600e3 && !seen.has(i.link) && seen.add(i.link))
      .sort((a, b) => b.ts - a.ts)
      .slice(0, PER_CATEGORY);
    categories.push({ id: cat.id, label: cat.label, emoji: cat.emoji, items });
  }
  console.log(report.join("\n"));

  const total = categories.reduce((n, c) => n + c.items.length, 0);
  if (total === 0) {
    console.error("Aucun article récupéré : données précédentes conservées.");
    process.exitCode = 1;
    return;
  }

  // sujets « machine à café » : la une en priorité, puis le reste
  const une = categories.find((c) => c.id === "une")?.items || [];
  const pool = [...une, ...categories.filter((c) => c.id !== "une").flatMap((c) => c.items.slice(0, 10))];
  const uniq = [...new Map(pool.map((i) => [i.link, i])).values()];
  const coffee = coffeeTopics(uniq);

  const [cult, digest] = await Promise.all([culture(date), aiDigest(coffee)]);

  const edition = { date, generatedAt: new Date().toISOString(), coffee, digest, culture: cult, categories };
  await mkdir(ARCHIVE, { recursive: true });
  await writeFile(path.join(DATA, "latest.json"), JSON.stringify(edition));

  // archive du jour : fusion avec les passages précédents de la journée (pour le suivi des sujets)
  const archFile = path.join(ARCHIVE, `${date}.json`);
  let prev = { date, items: [] };
  try { prev = JSON.parse(await readFile(archFile, "utf8")); } catch {}
  const byLink = new Map(prev.items.map((i) => [i.link, i]));
  for (const c of categories) for (const i of c.items) if (!byLink.has(i.link)) byLink.set(i.link, { id: i.id, title: i.title, link: i.link, source: i.source, excerpt: i.excerpt, ts: i.ts, cat: c.id });
  await writeFile(archFile, JSON.stringify({ date, items: [...byLink.values()].sort((a, b) => b.ts - a.ts) }));

  // purge + index des jours disponibles
  const limit = new Date(Date.now() - KEEP_DAYS * 864e5).toISOString().slice(0, 10);
  const days = [];
  for (const f of (await readdir(ARCHIVE)).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().reverse()) {
    if (f.slice(0, 10) < limit) await unlink(path.join(ARCHIVE, f));
    else days.push(f.slice(0, 10));
  }
  await writeFile(path.join(DATA, "index.json"), JSON.stringify({ days, updatedAt: edition.generatedAt }));
  console.log(`Édition ${date} : ${total} articles, ${coffee.length} sujets café, ${cult.onThisDay.length} éphémérides, résumé IA : ${digest ? "oui" : "non"}.`);
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
