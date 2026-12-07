// Construit scripts/data/mots.json à partir de Lexique 3.83 (CC BY-SA 4.0, www.lexique.org).
// Usage : node scripts/build-words.mjs chemin/vers/Lexique383.txt
// Ne garde que des mots courants, sans tiret ni apostrophe, de 2 à 10 lettres.
import { readFileSync, writeFileSync } from "node:fs";

const src = process.argv[2];
if (!src) { console.error("Usage : node scripts/build-words.mjs Lexique383.txt"); process.exit(1); }

const BLOCK = new Set(("CON CONNE CONNES CONS CONNARD PUTE PUTES PUTAIN BITE BITES COUILLE COUILLES MERDE MERDES " +
  "ENCULE ENCULER NIQUE NIQUER SALOPE SALOPES BRANLER CHIER CHIOTTES NEGRE NEGRES PEDE PEDES PD " +
  "BOUGNOUL GOUINE TAPETTE ZOB ZIZI NAZI NAZIS VIOL VIOLER VIOLEUR SUICIDE CUL CULS FOUTRE ANAL ANALE ANUS PENIS VAGIN SEXE SEXES PORNO NAZIE").split(" "));

// Mots de deux lettres admis (les autres sont surtout des sigles ou de l'anglais).
const TWO = new Set("DE LA JE ET LE IL UN NE TU EN ON DU SE ME AU CE AI SA TE VA MA OU SI AS ES TA VU EU NI PU OR AN SU LU BU OS NU RE RI DO MI CI US FA NE IF ZU".split(" "));
const norm = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/œ/g, "oe").replace(/æ/g, "ae").toUpperCase();
const num = (s) => parseFloat(String(s || "0").replace(",", ".")) || 0;
const KEEP = /^(NOM|ADJ|VER|AUX|ADV|PRE|CON|PRO|ART|ADJ:)/;

const lines = readFileSync(src, "utf8").split(/\r?\n/);
const head = lines[0].split("\t").map((h) => h.replace(/^\d+_/, ""));
const col = Object.fromEntries(head.map((h, i) => [h, i]));
const best = new Map();
for (const line of lines.slice(1)) {
  const f = line.split("\t");
  const ortho = f[col.ortho];
  if (!ortho || !/^[a-zàâäçéèêëîïôöùûüÿœæ]+$/.test(ortho)) continue;
  const cg = f[col.cgram];
  if (!KEEP.test(cg)) continue;
  const w = norm(ortho);
  if (!/^[A-Z]{2,10}$/.test(w) || BLOCK.has(w)) continue;
  const freq = num(f[col.freqfilms2]) + num(f[col.freqlivres]);
  const islem = f[col.islem] === "1";
  if (w.length === 2 && !TWO.has(w)) continue;
  if (freq < (w.length <= 3 ? 3 : w.length <= 5 ? 0.3 : 0.5)) continue;
  const prev = best.get(w);
  const score = freq + (islem ? 1000 : 0);
  if (prev && prev.score >= score) continue;
  best.set(w, { w, ortho, lemme: f[col.lemme], cg: cg.split(":")[0], info: (f[col.infover] || "").replace(/"/g, "").split(";")[0], genre: f[col.genre], nombre: f[col.nombre], freq, score });
}
const words = [...best.values()].sort((a, b) => b.freq - a.freq)
  .map((x) => [x.w, x.ortho, x.lemme, x.cg, [x.genre, x.nombre, x.info].filter(Boolean).join(" "), Math.round(x.freq * 10) / 10]);
const byLen = {};
for (const x of words) byLen[x[0].length] = (byLen[x[0].length] || 0) + 1;
writeFileSync(new URL("./data/mots.json", import.meta.url), JSON.stringify({
  source: "Lexique 3.83, B. New & C. Pallier, www.lexique.org",
  license: "CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/). Liste dérivée (filtrée), même licence.",
  fields: ["mot", "orthographe", "lemme", "categorie", "flexion", "frequence"],
  words,
}));
console.log(words.length, "mots", byLen);
