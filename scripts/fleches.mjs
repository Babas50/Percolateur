// Mots fléchés du jour : la grille est construite par un programme (remplissage par retour arrière)
// à partir de la liste de mots dérivée de Lexique 3.83 (CC BY-SA 4.0). Gemini ne rédige que les définitions.
// Usage : node scripts/fleches.mjs [--force] [--date AAAA-MM-JJ] [--no-ai]
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, unlinkSync, copyFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "public", "data", "mots");
const KEEP_DAYS = 30;
export const W = 9, H = 11; // colonne 0 et ligne 0 : cases définitions ; 8 x 10 cases intérieures
const MAX_RUN = 7; // mot le plus long autorisé
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const args = process.argv.slice(2);
const todayParis = () => new Intl.DateTimeFormat("fr-CA", { timeZone: "Europe/Paris" }).format(new Date());

// ---------- hasard reproductible (même date = même grille) ----------
export function rng(seedStr) {
  let h = 1779033703 ^ seedStr.length;
  for (let i = 0; i < seedStr.length; i++) { h = Math.imul(h ^ seedStr.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  let a = h >>> 0;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ---------- disposition : où mettre les cases définitions ----------
// Cadre classique : ligne 0 et colonne 0 alternent case définition / lettre. Une définition pointe
// à droite (r), en bas (d), ou avec une flèche coudée : à droite puis vers le bas (rd), en bas puis à droite (dr).
// Règles : toute suite de lettres fait au moins 2 lettres (sauf sur la ligne 0 en horizontal et la colonne 0
// en vertical, comme dans les grilles imprimées), au plus MAX_RUN ; chaque case définition porte 1 ou 2 définitions.
const frame = (r, c) => (r === 0 && c % 2 === 0) || (c === 0 && r % 2 === 0);
function runsOf(isDef) {
  const runs = [];
  for (const [dr, dc] of [[0, 1], [1, 0]]) {
    for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
      if (isDef[r][c]) continue;
      const pr = r - dr, pc = c - dc;
      if (pr >= 0 && pc >= 0 && !isDef[pr][pc]) continue; // pas le début d'une suite
      const cells = [];
      let rr = r, cc = c;
      while (rr < H && cc < W && !isDef[rr][cc]) { cells.push([rr, cc]); rr += dr; cc += dc; }
      runs.push({ h: dc === 1, cells });
    }
  }
  return runs;
}
// Renvoie la liste des mots (avec leur case définition), ou null si la disposition est invalide
export function slotsOf(isDef, maxRun = MAX_RUN) {
  const slots = [], load = {};
  for (const run of runsOf(isDef)) {
    const [r, c] = run.cells[0], n = run.cells.length;
    if (n < 2) { if ((run.h && r === 0) || (!run.h && c === 0)) continue; return null; }
    if (n > maxRun) return null;
    let clue;
    if (run.h) clue = c > 0 && isDef[r][c - 1] ? [r, c - 1, "r"] : r > 0 && isDef[r - 1][c] ? [r - 1, c, "dr"] : null;
    else clue = r > 0 && isDef[r - 1][c] ? [r - 1, c, "d"] : c > 0 && isDef[r][c - 1] ? [r, c - 1, "rd"] : null;
    if (!clue) return null;
    const k = clue[0] * W + clue[1];
    load[k] = (load[k] || 0) + 1;
    if (load[k] > 2) return null;
    slots.push({ r: clue[0], c: clue[1], dir: clue[2], cells: run.cells });
  }
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
    if (isDef[r][c] && !load[r * W + c]) return null; // case définition sans définition
    if (r && c && isDef[r][c] && isDef[r - 1][c] && isDef[r][c - 1] && isDef[r - 1][c - 1]) return null; // bloc 2 x 2
    if (c >= 2 && r && isDef[r][c] && isDef[r][c - 1] && isDef[r][c - 2]) return null; // trois cases grises alignées
    if (r >= 2 && c && isDef[r][c] && isDef[r - 1][c] && isDef[r - 2][c]) return null;
  }
  return slots;
}

export function makeLayout(rand) {
  for (let attempt = 0; attempt < 500; attempt++) {
    const isDef = Array.from({ length: H }, (_, r) => Array.from({ length: W }, (_, c) => frame(r, c)));
    const long = () => runsOf(isDef).filter((x) => x.cells.length > MAX_RUN);
    const extra = 1 + Math.floor(rand() * 3); // quelques coupes en plus pour varier les longueurs
    let added = 0;
    for (let guard = 0; guard < 40; guard++) {
      const L = long();
      let pool;
      if (L.length) pool = L[Math.floor(rand() * L.length)].cells;
      else if (added < extra) pool = runsOf(isDef).filter((x) => x.cells.length >= 6).flatMap((x) => x.cells);
      else break;
      const choices = pool.filter(([r, c]) => {
        if (r === 0 || c === 0) return false;
        isDef[r][c] = true; // essai : la disposition doit rester valide (hors longueur maximale)
        const ok = slotsOf(isDef, 99) !== null;
        isDef[r][c] = false;
        return ok;
      });
      if (!choices.length) break;
      const [r, c] = choices[Math.floor(rand() * choices.length)];
      isDef[r][c] = true;
      if (!L.length) added++;
    }
    if (slotsOf(isDef)) return isDef;
  }
  return null;
}

// ---------- dictionnaire indexé (bitsets par longueur / position / lettre) ----------
export function buildDict(words) {
  const byLen = {};
  for (const w of words) (byLen[w[0].length] ||= []).push(w);
  const dict = {};
  for (const [len, list] of Object.entries(byLen)) {
    const n = list.length, size = Math.ceil(n / 32);
    const bits = Array.from({ length: +len }, () => Array.from({ length: 26 }, () => new Uint32Array(size)));
    list.forEach((w, i) => { for (let p = 0; p < +len; p++) bits[p][w[0].charCodeAt(p) - 65][i >> 5] |= 1 << (i & 31); });
    const all = new Uint32Array(size).fill(0xffffffff);
    if (n % 32) all[size - 1] = (1 << (n % 32)) - 1 >>> 0;
    dict[len] = { list, bits, all, size };
  }
  return dict;
}

const popcount = (x) => { x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24; };

// ---------- remplissage par retour arrière (case la plus contrainte d'abord) ----------
export function fill(isDef, dict, rand, maxNodes = 60000) {
  const slots = slotsOf(isDef);
  const grid = Array.from({ length: H }, () => Array(W).fill(""));
  const used = new Set();
  const assigned = new Array(slots.length).fill(null);
  const cellSlots = {};
  slots.forEach((s, i) => s.cells.forEach(([r, c]) => (cellSlots[r * W + c] ||= []).push(i)));
  // préférence aléatoire mais pondérée par la fréquence (mots courants d'abord)
  const pref = {};
  for (const [len, d] of Object.entries(dict)) pref[len] = Float64Array.from(d.list, (w) => Math.log(1 + w[5]) + 2.5 * rand());

  function candidates(i) {
    const s = slots[i], d = dict[s.cells.length];
    if (!d) return null;
    const m = d.all.slice();
    s.cells.forEach(([r, c], p) => { const ch = grid[r][c]; if (ch) { const b = d.bits[p][ch.charCodeAt(0) - 65]; for (let k = 0; k < d.size; k++) m[k] &= b[k]; } });
    return m;
  }
  const count = (m) => { let n = 0; for (let k = 0; k < m.length; k++) if (m[k]) n += popcount(m[k]); return n; };
  let nodes = 0;
  function solve() {
    if (++nodes > maxNodes) return false;
    let best = -1, bestMask = null, bestN = Infinity;
    for (let i = 0; i < slots.length; i++) {
      if (assigned[i]) continue;
      const m = candidates(i);
      const n = m ? count(m) : 0;
      if (n === 0) return false;
      if (n < bestN) { best = i; bestMask = m; bestN = n; }
    }
    if (best < 0) return true;
    const s = slots[best], len = s.cells.length, d = dict[len], P = pref[len];
    const ids = [];
    for (let k = 0; k < d.size; k++) { let x = bestMask[k]; while (x) { const b = x & -x; ids.push(k * 32 + 31 - Math.clz32(b)); x ^= b; } }
    ids.sort((a, b) => P[b] - P[a]);
    for (const id of ids.slice(0, 40)) {
      const w = d.list[id][0];
      if (used.has(w)) continue;
      const before = s.cells.map(([r, c]) => grid[r][c]);
      s.cells.forEach(([r, c], p) => (grid[r][c] = w[p]));
      used.add(w); assigned[best] = d.list[id];
      // contrôle en avant : chaque mot croisé garde au moins un candidat
      let ok = true;
      for (const [r, c] of s.cells) for (const j of cellSlots[r * W + c]) if (!assigned[j] && j !== best) { const m = candidates(j); if (!m || !count(m)) { ok = false; break; } }
      if (ok && solve()) return true;
      used.delete(w); assigned[best] = null;
      s.cells.forEach(([r, c], p) => (grid[r][c] = before[p]));
      if (nodes > maxNodes) return false;
    }
    return false;
  }
  if (!solve()) return null;
  // un mot formé par croisement doit aussi être unique dans la grille
  return { slots, grid, words: assigned };
}

export function generate(dateStr, words, tries = 40) {
  const rand = rng("percolateur-" + dateStr);
  const dict = buildDict(words);
  for (let t = 0; t < tries; t++) {
    // parmi quelques dispositions, on garde celle qui a le moins de mots de 2 lettres et de cases grises
    let isDef = null, bestScore = Infinity;
    for (let k = 0; k < 12; k++) {
      const L = makeLayout(rand);
      if (!L) continue;
      const sl = slotsOf(L);
      const score = sl.filter((x) => x.cells.length === 2).length * 3 + L.flat().filter(Boolean).length - sl.length * 0.5;
      if (score < bestScore) { bestScore = score; isDef = L; }
    }
    if (!isDef) continue;
    const res = fill(isDef, dict, rand);
    if (res) return { isDef, ...res, tries: t + 1 };
  }
  return null;
}

// ---------- définitions ----------
const CAT = { NOM: "nom", ADJ: "adjectif", VER: "verbe", AUX: "verbe", ADV: "adverbe", PRE: "préposition", CON: "conjonction", PRO: "pronom", ART: "article" };

async function geminiDefs(items) {
  const key = process.env.GEMINI_API_KEY;
  if (!key || args.includes("--no-ai")) return null;
  const API = process.env.GEMINI_API_BASE || "https://generativelanguage.googleapis.com/v1beta";
  const headers = { "x-goog-api-key": key, "content-type": "application/json" };
  let models = process.env.GEMINI_MODEL ? [process.env.GEMINI_MODEL] : [];
  if (!models.length) {
    const r = await fetch(`${API}/models?pageSize=200`, { headers }).catch(() => null);
    if (!r?.ok) { console.warn("Gemini : liste des modèles indisponible", r?.status); return null; }
    const names = (await r.json()).models.filter((m) => m.supportedGenerationMethods?.includes("generateContent")).map((m) => m.name.replace(/^models\//, ""));
    const ver = (n) => parseFloat((n.match(/gemini-(\d+(?:\.\d+)?)/) || [0, 0])[1]);
    const sorted = (re) => names.filter((n) => re.test(n)).sort((a, b) => ver(b) - ver(a));
    models = sorted(/^gemini-[\d.]+-flash-lite$/).slice(0, 2); // Flash-Lite seulement (quota Flash trop faible)
  }
  const system = `Tu es verbicruciste. Tu écris les définitions d'une grille de mots fléchés française, pour le grand public.
Pour chaque mot : une définition très courte (2 à 4 mots, 22 caractères maximum), sans ambiguïté, qui mène à CE mot exact (respecte la forme : pluriel, féminin, conjugaison ; par exemple « Ils chantent » pour CHANTENT, « Fleurs rouges » pour ROSES).
Interdit : écrire le mot, sa racine ou un mot de sa famille ; inventer un sens. Pour un mot grammatical court, une définition classique de mots fléchés convient (« Note de musique », « Article défini »...).
Réponds en JSON : un tableau d'objets {n, def} dans le même ordre, un par mot.`;
  const user = items.map((x, i) => `${i + 1}. ${x.word} (${x.ortho} ; ${CAT[x.cg] || x.cg}${x.info ? ", " + x.info : ""}${x.lemme && x.lemme !== x.ortho ? ", de « " + x.lemme + " »" : ""})`).join("\n");
  const schema = { type: "ARRAY", items: { type: "OBJECT", properties: { n: { type: "INTEGER" }, def: { type: "STRING" } }, required: ["n", "def"] } };
  for (let attempt = 0; attempt < models.length * 2; attempt++) {
    const model = models[attempt % models.length];
    const r = await fetch(`${API}/models/${model}:generateContent`, {
      method: "POST", headers,
      body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: "user", parts: [{ text: user }] }],
        generationConfig: { responseMimeType: "application/json", responseSchema: schema, maxOutputTokens: 4096, temperature: 0.4 } }),
      signal: AbortSignal.timeout(90000),
    }).catch((e) => ({ ok: false, status: 0, text: async () => e.message }));
    console.log(`[gemini] mots fléchés ${model} ${r.ok ? "ok" : r.status === 429 ? "429 quota" : r.status === 503 ? "503 saturé" : "erreur " + r.status}`);
    if (r.ok) {
      const j = await r.json();
      const text = (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
      try {
        const arr = JSON.parse(text);
        const out = new Array(items.length).fill(null);
        for (const o of arr) if (o && o.n >= 1 && o.n <= items.length && typeof o.def === "string") out[o.n - 1] = o.def.trim();
        console.log(`Définitions rédigées par Gemini (${model}) : ${out.filter(Boolean).length}/${items.length}.`);
        return { defs: out, model };
      } catch { console.warn("Gemini : réponse illisible"); }
    } else console.warn(`Gemini ${model} HTTP ${r.status} : ${(await r.text()).replace(/\s+/g, " ").slice(0, 160)}`);
    await sleep(attempt % models.length === models.length - 1 ? 20000 : 2000);
  }
  return null;
}

// Repli : première définition du Wiktionnaire (CC BY-SA), raccourcie
function cleanWikitext(s) {
  let t = s;
  for (let i = 0; i < 4; i++) t = t.replace(/\{\{(?:lien|l|w)\|([^|}]+)[^{}]*\}\}/g, "$1").replace(/\{\{[^{}]*\}\}/g, "");
  return t.replace(/\[\[(?:[^|\]]*\|)?([^\]]+)\]\]/g, "$1").replace(/'{2,}/g, "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").replace(/^[\s,.;:]+/, "").trim();
}
async function wiktDef(title) {
  const url = `https://fr.wiktionary.org/w/api.php?action=query&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2&titles=${encodeURIComponent(title)}`;
  const r = await fetch(url, { headers: { "user-agent": "Percolateur/1.0 (mots fleches)" }, signal: AbortSignal.timeout(15000) }).catch(() => null);
  if (!r?.ok) return null;
  const page = (await r.json()).query?.pages?.[0];
  const text = page?.revisions?.[0]?.slots?.main?.content || "";
  const fr = ("\n" + text).split(/\n== *\{\{langue\|/).find((sec) => sec.startsWith("fr}}")) || "";
  for (const line of fr.split("\n")) {
    if (!/^# [^*:]/.test(line)) continue;
    const d = cleanWikitext(line.slice(2));
    if (d.length >= 3) return d;
  }
  return null;
}
const shorten = (d) => {
  let s = d.split(/[.;:(]/)[0].trim();
  if (s.length > 32) s = s.split(",")[0].trim();
  if (s.length > 32) s = s.slice(0, 32).replace(/\s+\S*$/, "") + "…";
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const fold = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();
const leaks = (def, x) => { const f = fold(def);
  if (x.word.length <= 3) return new RegExp(`(^|[^A-Z])${x.word}([^A-Z]|$)`).test(f); // mot court : mot entier seulement
  const stem = x.word.slice(0, Math.max(4, x.word.length - 2)); return f.includes(x.word) || (x.word.length >= 5 && f.includes(stem)) || (x.lemme && x.lemme.length >= 4 && f.includes(fold(x.lemme))); };

async function definitions(items) {
  const g = await geminiDefs(items);
  const defs = items.map((x, i) => {
    const d = g?.defs[i];
    return d && d.length <= 40 && !leaks(d, x) ? { def: d, src: "ia" } : null;
  });
  const missing = defs.map((d, i) => (d ? -1 : i)).filter((i) => i >= 0);
  if (missing.length) console.log(`Repli Wiktionnaire pour ${missing.length} mot(s).`);
  for (const i of missing) {
    const x = items[i];
    let d = null;
    const direct = await wiktDef(x.ortho);
    if (direct && !/^(Pluriel|Féminin|Masculin|Première|Deuxième|Troisième|Participe|Ancienne orthographe)/i.test(direct)) d = shorten(direct);
    else if (x.lemme && x.lemme !== x.ortho) {
      const base = await wiktDef(x.lemme);
      if (base) d = x.cg === "VER" || x.cg === "AUX" ? `${shorten(base)} (forme conjuguée)` : shorten(base) + (/p/.test(x.info) ? " (pl.)" : "");
    }
    if (d && !leaks(d, x)) defs[i] = { def: d, src: "wiktionnaire" };
    await sleep(150);
  }
  return { defs, model: g?.model || null };
}

// ---------- programme principal ----------
async function main() {
  const date = args.includes("--date") ? args[args.indexOf("--date") + 1] : todayParis();
  const file = path.join(OUT, `${date}.json`);
  if (existsSync(file) && !args.includes("--force")) { console.log(`Grille du ${date} déjà prête.`); return; }
  mkdirSync(OUT, { recursive: true });
  const { words } = JSON.parse(readFileSync(path.join(ROOT, "scripts", "data", "mots.json"), "utf8"));
  const t0 = Date.now();
  const res = generate(date, words);
  if (!res) { console.warn("Aucune grille trouvée : on garde celle de la veille."); return; }
  console.log(`Grille remplie en ${Date.now() - t0} ms (${res.tries} essai(s)), ${res.slots.length} mots.`);
  const items = res.slots.map((s, i) => { const w = res.words[i]; return { word: w[0], ortho: w[1], lemme: w[2], cg: w[3], info: w[4] }; });
  const { defs, model } = await definitions(items);
  const missing = defs.filter((d) => !d).length;
  if (missing > 3) { console.warn(`${missing} définitions manquantes : on garde la grille de la veille.`); return; }
  const out = {
    version: 1, date, generatedAt: new Date().toISOString(), width: W, height: H,
    ai: model ? { provider: "Gemini", model } : null,
    grid: res.grid.map((row, r) => row.map((ch, c) => (res.isDef[r][c] ? "#" : ch)).join("")),
    clues: res.slots.map((s, i) => ({ r: s.r, c: s.c, dir: s.dir, len: s.cells.length, answer: items[i].word,
      def: defs[i]?.def || CAT[items[i].cg] || "Mot", src: defs[i]?.src || "categorie" })),
    attribution: "Mots : Lexique 3.83 (www.lexique.org, CC BY-SA 4.0). Définitions de secours : Wiktionnaire (CC BY-SA).",
  };
  writeFileSync(file, JSON.stringify(out));
  copyFileSync(file, path.join(OUT, "latest.json"));
  const days = readdirSync(OUT).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
  for (const f of days.slice(0, Math.max(0, days.length - KEEP_DAYS))) unlinkSync(path.join(OUT, f));
  console.log(out.grid.join("\n"));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e); process.exit(1); });
