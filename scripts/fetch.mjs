// Percolateur : collecte quotidienne -> public/data/*.json
// 1. flux RSS  2. regroupement des articles par sujet  3. lecture du texte des articles
// 4. résumé en points clés par l'API Claude (si ANTHROPIC_API_KEY)  5. culture générale (Wikipédia)
// Le texte intégral des articles sert uniquement d'entrée au résumé : il n'est jamais enregistré ni publié.
import { readFile, writeFile, mkdir, readdir, unlink } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA = path.join(ROOT, "public", "data");
const ARCHIVE = path.join(DATA, "archive");
const CACHE_FILE = path.join(DATA, "cache", "summaries.json");
const KEEP_DAYS = 90; // historique conservé pour le suivi des sujets
const PER_CATEGORY = 80; // articles retenus par rubrique (les prioritaires d'abord)
const MAX_AGE_H = 36; // âge max d'un article dans l'édition du jour
const EXCERPT_LEN = 300; // chapô RSS conservé (repli sans IA)
const ARTICLE_CHARS = 7000; // texte lu par article, envoyé au modèle
const MAX_SUMMARIES = +(process.env.MAX_SUMMARIES || 75); // plafond de fiches NOUVELLES par édition (2 éditions : 150 par jour)
const MAX_PER_DAY = +(process.env.MAX_SUMMARIES_PER_DAY || 150); // plafond de fiches nouvelles par jour
const USAGE_FILE = path.join(DATA, "cache", "usage.json");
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
  if (!s || s.length <= n) return s || "";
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

async function get(url, as = "text", timeout = 20000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeout);
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "*/*", "Accept-Language": "fr-FR,fr;q=0.9" }, signal: ctrl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return as === "json" ? r.json() : r.text();
  } finally {
    clearTimeout(t);
  }
}
async function pool(list, n, fn) {
  const out = new Array(list.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => {
    while (i < list.length) { const k = i++; out[k] = await fn(list[k], k); }
  }));
  return out;
}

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
    // Google Actualités : l'éditeur réel est dans <source>, le titre se termine par « - Éditeur »
    const pub = stripTags(tag(b, "source"));
    if (pub) {
      const t = title.endsWith(" - " + pub) ? title.slice(0, -(pub.length + 3)) : title;
      return { id: idOf(link), title: t, link, source: pub, excerpt: "", image, ts, viaGoogle: true };
    }
    return { id: idOf(link), title, link, source, excerpt: clip(desc, EXCERPT_LEN), image, ts };
  }).filter((i) => i.title && /^https?:\/\//.test(i.link));
}

// ---------- texte d'un article (pour le résumé uniquement) ----------
async function articleText(url) {
  if (/^https:\/\/news\.google\./.test(url)) return ""; // liens de redirection : texte inaccessible
  try {
    const html = await get(url, "text", 15000);
    const body = (html.match(/<article\b[\s\S]*?<\/article>/i) || [html])[0]
      .replace(/<(script|style|noscript|figure|aside|nav|footer|form)\b[\s\S]*?<\/\1>/gi, " ");
    const paras = (body.match(/<p\b[^>]*>[\s\S]*?<\/p>/gi) || [])
      .map(stripTags)
      .filter((p) => p.length > 70 && !/abonn|cookies|newsletter|inscrivez|publicité|Lire aussi|Vous pouvez partager/i.test(p));
    return [...new Set(paras)].join("\n").slice(0, ARTICLE_CHARS);
  } catch {
    return "";
  }
}

// ---------- regroupement par sujet ----------
const norm = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const STOP = new Set("avec dans pour plus mais sans sous entre après avant contre selon depuis leur leurs elle elles nous vous ils sont était être avoir fait faire cette celui celle ceux comme tout tous toute toutes quand quoi dont donc encore aussi très bien même alors deux trois premier première nouvelle nouveau nouveaux nouvelles face vers chez lors fois ainsi mois jour jours année ans semaine direct vidéo video photos info infos voici pourquoi comment quel quelle quels quelles texte selon apres heures suivez enfin voici quoi faut savoir retenir comment pourquoi bon plan prix meilleurs meilleur test".split(" ").map(norm));
const tokens = (s) => new Set(norm(s).split(/[^a-z0-9-]+/).map((w) => w.replace(/^-+|-+$/g, "")).filter((w) => (w.length >= 4 || /^\d{2,}$/.test(w)) && !STOP.has(w)));

// mots-clés prioritaires : un mot court (IA, PS5…) doit être un mot entier
function kwMatcher(keywords = []) {
  const res = keywords.map((k) => norm(k).trim()).filter(Boolean).map((k) => new RegExp(`(^|[^a-z0-9])${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}${k.length <= 3 ? "([^a-z0-9]|$)" : ""}`));
  return (text) => { const t = norm(text); return res.some((r) => r.test(t)); };
}

// regroupement glouton autour d'un titre « graine » (évite les chaînes A~B~C sans rapport)
function clusterStories(items) {
  const toks = items.map((i) => tokens(i.title));
  const ext = items.map((i, k) => new Set([...toks[k], ...tokens(i.excerpt.slice(0, 160))]));
  // rareté des mots : « Macron » ou « Google » seuls ne suffisent pas à dire qu'il s'agit du même sujet
  const df = new Map();
  for (const t of ext) for (const w of t) df.set(w, (df.get(w) || 0) + 1);
  const N = items.length;
  const idf = (w) => Math.log((N + 1) / (df.get(w) || 1));
  const rare = Math.log((N + 1) / 4);
  const clusters = [];
  items.forEach((it, k) => {
    let best = null, bestScore = 0;
    for (const c of clusters) {
      if (c.g.length >= 4 || c.g.some((x) => x.source === it.source)) continue;
      const tc = [...toks[c.seed]].filter((w) => toks[k].has(w));
      const ec = [...ext[c.seed]].filter((w) => ext[k].has(w));
      const tw = tc.reduce((a, w) => a + idf(w), 0);
      const ew = ec.reduce((a, w) => a + idf(w), 0);
      const hasRare = tc.some((w) => idf(w) >= rare);
      const ok = hasRare && (tw >= 2.2 * rare || (tc.length >= 1 && ew >= 3.5 * rare));
      if (ok && tw + ew > bestScore) { best = c; bestScore = tw + ew; }
    }
    if (best) best.g.push(it); else clusters.push({ seed: k, g: [it] });
  });
  return clusters.map(({ g }) => {
    const lead = g[0];
    const cats = [...new Set(g.map((x) => x.cat))];
    return {
      id: lead.id,
      cat: cats.find((c) => c !== "une") || cats[0],
      cats,
      prio: g.some((x) => x.prio),
      title: lead.title,
      ts: Math.max(...g.map((x) => x.ts)),
      image: g.find((x) => x.image)?.image || "",
      sources: g.map((x) => ({ name: x.source, title: x.title, link: x.link, excerpt: x.excerpt })),
    };
  });
}

// ---------- résumés IA : Gemini (GEMINI_API_KEY) ou Claude (ANTHROPIC_API_KEY) ----------
// llm.generate(system, user) renvoie { titre, chapo, points, contexte } ou null.
let llm = null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// journal des requêtes Gemini : une ligne par appel, compteurs par modèle et par code de réponse
const reqLog = { total: 0, byStatus: {}, byModel: {} };
function logRequest(model, status, ms) {
  reqLog.total++;
  reqLog.byStatus[status] = (reqLog.byStatus[status] || 0) + 1;
  const m = (reqLog.byModel[model] ||= {});
  m[status] = (m[status] || 0) + 1;
  const label = status === 200 ? "ok" : status === 429 ? "429 quota" : status === 503 ? "503 saturé" : status === 0 ? "réseau/délai" : `erreur ${status}`;
  console.log(`[gemini] #${reqLog.total} ${model} ${label} (${(ms / 1000).toFixed(1)} s)`);
}

async function initGemini(key) {
  const API = process.env.GEMINI_API_BASE || "https://generativelanguage.googleapis.com/v1beta";
  const headers = { "x-goog-api-key": key, "content-type": "application/json" };
  let model = process.env.GEMINI_MODEL;
  let candidates = model ? [model] : [];
  if (!model) {
    // choix automatique : le Flash-Lite stable le plus récent, sinon le Flash stable le plus récent
    const r = await fetch(`${API}/models?pageSize=200`, { headers });
    if (!r.ok) throw new Error(`liste des modèles : HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
    const names = (await r.json()).models.filter((m) => m.supportedGenerationMethods?.includes("generateContent")).map((m) => m.name.replace(/^models\//, ""));
    const ver = (n) => parseFloat((n.match(/gemini-(\d+(?:\.\d+)?)/) || [0, 0])[1]);
    const pick = (re) => names.filter((n) => re.test(n)).sort((a, b) => ver(b) - ver(a))[0];
    // candidats par ordre de préférence : Flash-Lite stables (récent d'abord), puis Flash stables
    const sorted = (re) => names.filter((n) => re.test(n)).sort((a, b) => ver(b) - ver(a));
    // Flash-Lite seulement : les modèles Flash n'ont qu'une vingtaine de requêtes gratuites par jour
    candidates = sorted(/^gemini-[\d.]+-flash-lite$/).slice(0, 2);
    if (!candidates.length) candidates = [pick(/^gemini-[\d.]+-flash-lite/)].filter(Boolean);
    model = candidates[0];
    if (!model) throw new Error("aucun modèle Gemini Flash-Lite disponible pour cette clé");
  }
  const minGap = 60000 / +(process.env.GEMINI_RPM || 8); // rythme sous la limite de requêtes par minute
  let last = 0;
  const dead = new Set(), busy = new Set();
  const schema = { type: "OBJECT", properties: { titre: { type: "STRING" }, chapo: { type: "STRING" }, points: { type: "ARRAY", items: { type: "STRING" } }, contexte: { type: "STRING" } }, required: ["titre", "chapo", "points", "contexte"] };
  const self = {
    name: "Gemini", model, used: 0, inTok: 0, outTok: 0, exhausted: false, concurrency: 1,
    async generate(system, user) {
      if (self.exhausted) return null;
      for (let attempt = 0; attempt < 10; attempt++) {
        const wait = last + minGap - Date.now();
        if (wait > 0) await sleep(wait);
        last = Date.now();
        const t0 = Date.now(), usedModel = self.model;
        const r = await fetch(`${API}/models/${self.model}:generateContent`, {
          method: "POST", headers,
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents: [{ role: "user", parts: [{ text: user }] }],
            generationConfig: { responseMimeType: "application/json", responseSchema: schema, maxOutputTokens: 4096, temperature: 0.3 },
          }),
          signal: AbortSignal.timeout(60000),
        }).catch((e) => ({ ok: false, status: 0, text: async () => e.message }));
        logRequest(usedModel, r.ok ? 200 : r.status, Date.now() - t0);
        if (r.ok) {
          const j = await r.json();
          self.used++;
          self.inTok += j.usageMetadata?.promptTokenCount || 0;
          self.outTok += j.usageMetadata?.candidatesTokenCount || 0;
          const text = (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
          try { return JSON.parse(text); } catch { return null; }
        }
        const body = await r.text();
        self.errors = (self.errors || 0) + 1;
        if (self.errors <= 4) console.warn(`Gemini ${self.model} HTTP ${r.status} : ${body.replace(/\s+/g, " ").slice(0, 200)}`);
        const daily = r.status === 429 && /per ?day|PerDay|daily/i.test(body);
        if (r.status === 429 && !daily) { // limite par minute : on patiente
          await sleep(Math.min(30, parseFloat((body.match(/"retryDelay":\s*"([\d.]+)s"/) || [0, 15])[1])) * 1000 + 1000);
          continue;
        }
        if (r.status === 404 || r.status === 400 || r.status === 403 || daily) dead.add(self.model); // modèle indisponible pour cette clé, ou quota du jour atteint
        else busy.add(self.model); // 5xx, saturation passagère
        const alive = candidates.filter((m) => !dead.has(m));
        if (!alive.length) { self.exhausted = true; console.warn("Gemini : plus aucun modèle utilisable (quota du jour atteint ?), les sujets restants gardent le chapô de l'éditeur."); return null; }
        let next = alive.find((m) => !busy.has(m));
        if (!next) { busy.clear(); await sleep(20000); next = alive[0]; }
        if (next !== self.model) { console.warn(`Gemini : bascule de ${self.model} vers ${next}.`); self.model = next; }
      }
      return null;
    },
  };
  return self;
}

async function initClaude() {
  const [{ default: Anthropic }, { z }, { zodOutputFormat }] = await Promise.all([
    import("@anthropic-ai/sdk"), import("zod"), import("@anthropic-ai/sdk/helpers/zod"),
  ]);
  const format = zodOutputFormat(z.object({ titre: z.string(), chapo: z.string(), points: z.array(z.string()), contexte: z.string() }));
  const client = new Anthropic();
  const model = process.env.CLAUDE_MODEL || "claude-haiku-5-5";
  const self = {
    name: "Claude", model, used: 0, inTok: 0, outTok: 0, exhausted: false, concurrency: 4,
    async generate(system, user) {
      const res = await client.messages.parse({ model, max_tokens: 4000, output_config: { effort: "low", format }, system, messages: [{ role: "user", content: user }] });
      self.used++;
      self.inTok += res.usage?.input_tokens || 0;
      self.outTok += res.usage?.output_tokens || 0;
      return res.stop_reason === "refusal" ? null : res.parsed_output;
    },
  };
  return self;
}

async function initLLM() {
  try {
    if (process.env.GEMINI_API_KEY) llm = await initGemini(process.env.GEMINI_API_KEY);
    else if (process.env.ANTHROPIC_API_KEY) llm = await initClaude();
    if (llm) console.log(`Fiches rédigées par ${llm.name} (${llm.model}).`);
  } catch (e) {
    console.warn("IA indisponible :", e.message);
    llm = null;
  }
  return !!llm;
}
const SYSTEM = `Tu rédiges les fiches d'une application française de revue de presse quotidienne.
À partir des textes d'articles fournis (parfois partiels), écris une fiche autonome qui permet de comprendre le sujet sans lire les articles :
- "titre" : un titre factuel et neutre, 12 mots maximum ;
- "chapo" : 2 ou 3 phrases qui disent l'essentiel (qui, quoi, où, quand) ;
- "points" : 4 à 6 points clés, une phrase complète chacun, avec les chiffres, noms et dates importants ;
- "contexte" : 1 ou 2 phrases de contexte utile pour comprendre l'enjeu, ou une chaîne vide si les textes n'en donnent pas.
Règles : français courant ; reformule entièrement avec tes propres mots, ne recopie jamais une phrase des articles, pas de citation de plus de dix mots ; n'ajoute aucun fait absent des textes ; si les sources divergent, dis-le ; si le texte est très partiel, contente-toi de ce qui est établi.`;

async function summarize(story, texts) {
  const docs = story.sources.map((s, i) => `<article source="${s.name}">\nTitre : ${s.title}\nChapô : ${s.excerpt}\n${texts[i] ? `Texte :\n${texts[i]}` : "(texte intégral non disponible)"}\n</article>`).join("\n\n");
  const o = await llm.generate(SYSTEM, docs);
  if (!o || !o.titre || !Array.isArray(o.points)) return null;
  return { title: o.titre, chapo: o.chapo, points: o.points.slice(0, 6), context: o.contexte, ai: true };
}

// repli sans IA : chapôs fournis par les éditeurs dans leurs flux RSS
function fallbackSummary(story) {
  const ex = story.sources.map((s) => s.excerpt).filter(Boolean);
  return { title: story.title, chapo: ex[0] || "", points: [], context: "", ai: false };
}

// ---------- culture générale : Wikipédia (CC BY-SA) ----------
async function wikiSummary(title) {
  const s = await get(`https://fr.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, "_"))}`, "json");
  return { title: s.title, extract: s.extract || "", link: s.content_urls?.desktop?.page || "", image: s.thumbnail?.source || "" };
}
async function wikiPlain(title, chars = 12000) {
  const u = `https://fr.wikipedia.org/w/api.php?action=query&format=json&prop=extracts&explaintext=1&redirects=1&exchars=${chars}&titles=${encodeURIComponent(title)}`;
  const j = await get(u, "json");
  return Object.values(j.query?.pages || {})[0]?.extract || "";
}
async function culture(dateStr) {
  const [y, m, d] = dateStr.split("-");
  const out = { featured: null, onThisDay: [], mostRead: [], attribution: "Textes issus de Wikipédia (licence CC BY-SA 4.0), parfois résumés." };
  let feed = {};
  try { feed = await get(`https://api.wikimedia.org/feed/v1/wikipedia/fr/featured/${y}/${m}/${d}`, "json"); } catch (e) { console.warn("Wikipédia featured :", e.message); }

  // article du jour : sinon un « Article de qualité » choisi selon la date
  try {
    let title = feed.tfa?.titles?.canonical || feed.tfa?.title;
    let label = "Article du jour";
    if (!title) {
      const api = "https://fr.wikipedia.org/w/api.php?action=query&format=json&list=categorymembers&cmnamespace=0&cmlimit=500&cmtitle=" + encodeURIComponent("Catégorie:Article de qualité");
      const list = (await get(api, "json")).query.categorymembers;
      const seed = [...dateStr].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
      title = list[seed % list.length].title;
      label = "Article de qualité du jour";
    }
    const s = await wikiSummary(title);
    const plain = await wikiPlain(title).catch(() => "");
    // texte de présentation plus complet (introduction de l'article, CC BY-SA)
    const intro = plain.split(/\n==/)[0].trim();
    if (intro.length > s.extract.length) s.extract = clip(intro.replace(/\n+/g, "\n"), 1800);
    out.featured = { ...s, label, points: [] };
    if (llm && plain) {
      {
        const r = await llm.generate("Tu résumes un article encyclopédique pour un lecteur curieux, en français. \"titre\" : le sujet. \"chapo\" : 2 phrases de présentation. \"points\" : 5 à 7 faits marquants à retenir, une phrase chacun. \"contexte\" : une anecdote ou un fait étonnant tiré du texte, ou chaîne vide. N'ajoute rien qui ne soit pas dans le texte.", `Article « ${title} » :\n${plain}`);
        if (r?.points) { out.featured.points = r.points; out.featured.fun = r.contexte; out.featured.ai = true; }
      }
    }
  } catch (e) { console.warn("Wikipédia article du jour :", e.message); }

  // éphéméride : l'événement + le résumé de la page liée, lisible sans quitter l'appli
  let events = feed.onthisday || [];
  if (!events.length) {
    try { events = (await get(`https://api.wikimedia.org/feed/v1/wikipedia/fr/onthisday/selected/${m}/${d}`, "json")).selected || []; } catch (e) { console.warn("Wikipédia onthisday :", e.message); }
  }
  const sorted = events.slice().sort((a, b) => b.year - a.year);
  const step = Math.max(1, Math.floor(sorted.length / 5));
  // page liée la plus pertinente : celle dont le titre partage le plus de mots avec l'événement
  const bestPage = (e) => {
    const txt = norm(e.text);
    const proper = new Set((e.text.match(/\b\p{Lu}[\p{L}'-]+/gu) || []).map((w) => norm(w)));
    const score = (pg) => {
      const toks = [...tokens(norm(pg.normalizedtitle || pg.titles?.normalized || pg.title || ""))].filter((w) => txt.includes(w));
      return toks.filter((w) => [...proper].some((p) => p.includes(w))).length * 100 + toks.length * 10 + (pg.extract || "").length / 1000;
    };
    return (e.pages || []).slice().sort((a, b) => score(b) - score(a))[0];
  };
  out.onThisDay = sorted.filter((_, i) => i % step === 0).slice(0, 5).map((e) => {
    const p = bestPage(e);
    return { year: e.year, text: e.text, about: p ? (p.normalizedtitle || p.titles?.normalized || p.title) : "", detail: clip(p?.extract || "", 900), link: p?.content_urls?.desktop?.page || "" };
  });

  out.mostRead = (feed.mostread?.articles || []).filter((a) => !/^(Spécial|Wikipédia|Portail):/.test(a.title)).slice(0, 6).map((a) => ({
    title: a.normalizedtitle || a.titles?.normalized || a.title, description: a.description || "", extract: clip(a.extract || "", 700), link: a.content_urls?.desktop?.page,
  }));
  return out;
}

// ---------- principal ----------
async function main() {
  const conf = JSON.parse(await readFile(process.env.SOURCES_FILE || path.join(ROOT, "sources.json"), "utf8"));
  const date = todayParis();
  const now = Date.now();
  const report = [];
  const cats = [];

  for (const cat of conf.categories) {
    // f.require : on ne garde d'un flux que les articles qui citent un de ces mots (ex. le nom d'une commune dans un flux départemental)
    const results = await Promise.allSettled(cat.feeds.map((f) => get(f.url).then((x) => { const items = parseFeed(x, f.name); const req = f.require?.length ? kwMatcher(f.require) : null; return req ? items.filter((i) => req(`${i.title} ${i.excerpt}`)) : items; })));
    let items = [];
    results.forEach((r, i) => {
      const f = cat.feeds[i];
      if (r.status === "fulfilled") { items.push(...r.value); report.push(`ok   ${String(r.value.length).padStart(3)}  ${f.url}`); }
      else report.push(`ERR  ${r.reason?.message}  ${f.url}`);
    });
    const seen = new Set();
    const isPrio = kwMatcher(cat.priority);
    const isExcluded = cat.exclude?.length ? kwMatcher(cat.exclude) : () => false; // ex. les autres communes homonymes
    items = items
      .filter((i) => !isExcluded(`${i.title} ${i.excerpt}`))
      .filter((i) => now - i.ts < (cat.maxAgeH || MAX_AGE_H) * 3600e3 && !seen.has(i.link) && seen.add(i.link))
      .map((i) => ({ ...i, cat: cat.id, prio: isPrio(`${i.title} ${i.excerpt}`) }))
      .sort((a, b) => b.prio - a.prio || b.ts - a.ts)
      .slice(0, PER_CATEGORY);
    cats.push({ ...cat, items });
  }
  console.log(report.join("\n"));
  const all = [...new Map(cats.flatMap((c) => c.items).map((i) => [i.link, i])).values()];
  if (!all.length) { console.error("Aucun article récupéré : données précédentes conservées."); process.exitCode = 1; return; }

  // sujets : la une d'abord pour que ses titres servent de graines
  const ordered = [...all.filter((i) => i.cat === "une"), ...all.filter((i) => i.cat !== "une").sort((a, b) => b.ts - a.ts)];
  const stories = clusterStories(ordered);
  const byLink = new Map();
  for (const s of stories) for (const src of s.sources) byLink.set(src.link, s.id);

  // « machine à café » : sujets repris par plusieurs rédactions, puis la une
  const coffee = stories.filter((s) => s.sources.length > 1).sort((a, b) => b.sources.length - a.sources.length).slice(0, 6).map((s) => s.id);
  for (const s of stories) { if (coffee.length >= 6) break; if (s.cats.includes("une") && !coffee.includes(s.id)) coffee.push(s.id); }

  // résumés : cache d'abord, puis nouveaux résumés par ordre d'importance, dans la limite du plafond
  let cache = {};
  try { cache = JSON.parse(await readFile(CACHE_FILE, "utf8")); } catch {}
  const hasAI = await initLLM();
  const fromCache = (s) => { for (const src of s.sources) { const c = cache[idOf(src.link)]; if (c) return c.summary; } return null; };
  const priority = (s) => (coffee.includes(s.id) ? 0 : s.prio ? 1 : s.cats.includes("une") ? 2 : s.sources.length > 1 ? 3 : 4) * 1e13 - s.ts;
  const todo = [];
  for (const s of stories) {
    const c = fromCache(s);
    if (c) s.summary = c;
    else if (hasAI) todo.push(s);
  }
  todo.sort((a, b) => priority(a) - priority(b));
  let usage = { date, count: 0 };
  try { const u = JSON.parse(await readFile(USAGE_FILE, "utf8")); if (u.date === date) usage = u; } catch {}
  const batch = todo.slice(0, Math.max(0, Math.min(MAX_SUMMARIES, MAX_PER_DAY - usage.count)));
  let failures = 0, streak = 0, done = 0;
  const deadline = Date.now() + +(process.env.LLM_BUDGET_MIN || 25) * 60000; // durée maximale consacrée aux fiches
  const t0 = Date.now();
  await pool(batch, llm?.concurrency || 1, async (s) => {
    if (llm?.exhausted) return;
    if (Date.now() > deadline) { if (!llm.timeout) console.warn("Temps alloué aux fiches écoulé : la suite à la prochaine édition."); llm.timeout = true; return; }
    try {
      const texts = await Promise.all(s.sources.slice(0, 3).map((x) => articleText(x.link)));
      const sum = await summarize(s, texts);
      if (sum) {
        s.summary = sum; streak = 0; done++;
        for (const src of s.sources) cache[idOf(src.link)] = { at: now, summary: sum };
        if (done % 10 === 0) console.log(`  ${done} fiches rédigées (${Math.round((Date.now() - t0) / 1000)} s)`);
      } else if (++streak >= 3 && llm) { llm.exhausted = true; console.warn("3 échecs d'affilée : arrêt des fiches pour cette édition."); }
    } catch (e) {
      failures++;
      if (failures <= 3) console.warn("Résumé impossible :", e.message);
      if (++streak >= 3 && llm) { llm.exhausted = true; console.warn("3 échecs d'affilée : arrêt des fiches pour cette édition."); }
    }
  });
  if (llm) {
    usage.requests ||= { total: 0, byStatus: {} };
    usage.requests.total += reqLog.total;
    for (const [k, v] of Object.entries(reqLog.byStatus)) usage.requests.byStatus[k] = (usage.requests.byStatus[k] || 0) + v;
  }
  if (llm) { usage.count += llm.used; await mkdir(path.dirname(USAGE_FILE), { recursive: true }); await writeFile(USAGE_FILE, JSON.stringify(usage)); }
  for (const s of stories) if (!s.summary) s.summary = fallbackSummary(s);
  for (const s of stories) s.sources = s.sources.map(({ name, title, link }) => ({ name, title, link }));

  // Wikipédia : une seule fois par jour (première édition) ; ensuite on reprend la culture déjà publiée
  let cult = null;
  try {
    const prevEd = JSON.parse(await readFile(path.join(DATA, "latest.json"), "utf8"));
    if (prevEd.date === date && prevEd.culture?.featured) { cult = prevEd.culture; console.log("Culture : reprise de l'édition du matin (Wikipédia déjà interrogé aujourd'hui)."); }
  } catch {}
  if (!cult) cult = await culture(date);

  // purge du cache (4 jours)
  for (const [k, v] of Object.entries(cache)) if (now - v.at > 4 * 864e5) delete cache[k];
  await mkdir(path.dirname(CACHE_FILE), { recursive: true });
  await writeFile(CACHE_FILE, JSON.stringify(cache));

  const edition = {
    version: 2,
    date,
    generatedAt: new Date().toISOString(),
    ai: llm ? { provider: llm.name, model: llm.model, newSummaries: llm.used, inputTokens: llm.inTok, outputTokens: llm.outTok, requests: reqLog } : null,
    coffee,
    stories,
    categories: cats.map((c) => ({ id: c.id, label: c.label, emoji: c.emoji, priority: c.priority || [], stories: [...new Set(c.items.map((i) => byLink.get(i.link)))] })),
    culture: cult,
  };
  await mkdir(ARCHIVE, { recursive: true });
  await writeFile(path.join(DATA, "latest.json"), JSON.stringify(edition));

  // archive du jour : fusion avec les passages précédents (pour le suivi des sujets)
  const archFile = path.join(ARCHIVE, `${date}.json`);
  let prev = { stories: [] };
  try { prev = JSON.parse(await readFile(archFile, "utf8")); } catch {}
  const arch = new Map((prev.stories || []).map((s) => [s.id, s]));
  for (const s of stories) {
    const old = [...arch.values()].find((a) => a.sources.some((x) => s.sources.some((y) => y.link === x.link)));
    if (old) arch.delete(old.id);
    arch.set(s.id, { id: s.id, cat: s.cat, ts: s.ts, prio: s.prio, sources: s.sources, ...s.summary });
  }
  await writeFile(archFile, JSON.stringify({ date, stories: [...arch.values()].sort((a, b) => b.ts - a.ts) }));

  // purge + index des jours disponibles
  const limit = new Date(Date.now() - KEEP_DAYS * 864e5).toISOString().slice(0, 10);
  const days = [];
  for (const f of (await readdir(ARCHIVE)).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().reverse()) {
    if (f.slice(0, 10) < limit) await unlink(path.join(ARCHIVE, f));
    else days.push(f.slice(0, 10));
  }
  await writeFile(path.join(DATA, "index.json"), JSON.stringify({ days, updatedAt: edition.generatedAt }));
  const aiCount = stories.filter((s) => s.summary.ai).length;
  if (reqLog.total) console.log(`Requêtes Gemini de cette édition : ${reqLog.total} (${Object.entries(reqLog.byStatus).map(([k, v]) => `${k === "200" ? "ok" : k}: ${v}`).join(", ")}) ; par modèle : ${JSON.stringify(reqLog.byModel)} ; aujourd'hui : ${usage.requests?.total ?? reqLog.total} requêtes ${JSON.stringify(usage.requests?.byStatus || {})}.`);
  console.log(`Édition ${date} : ${all.length} articles, ${stories.length} sujets (${aiCount} résumés IA dont ${llm?.used ?? 0} nouveaux, ${todo.length - (llm?.used ?? 0)} en attente ; ${usage.count}/${MAX_PER_DAY} aujourd'hui), culture : ${cult.featured ? "ok" : "absente"}.`);
  if (llm) {
    console.log(`Consommation ${llm.name} (${llm.model}) : ${llm.inTok} jetons en entrée, ${llm.outTok} en sortie.`);
    if (llm.used === 0 && batch.length) console.error("Aucune fiche n'a pu être produite : vérifiez la clé API et son quota.");
  } else console.log("Fiches IA désactivées (pas de secret GEMINI_API_KEY ni ANTHROPIC_API_KEY) : chapôs des éditeurs affichés.");
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
