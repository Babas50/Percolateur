// Construit public/data/fetes.json à partir de « Les saints et fêtes du calendrier » (data.gouv.fr, Licence Ouverte / Etalab)
// Usage : node scripts/build-fetes.mjs   (source : scripts/data/saints-source.json)
import { readFileSync, writeFileSync } from "node:fs";
const src = JSON.parse(readFileSync(new URL("./data/saints-source.json", import.meta.url), "utf8"));
const fix = (s) => s.replace(/à®/g, "î").replace(/à«/g, "ë").replace(/\s+/g, " ").trim();
const pretty = (s) => fix(s).replace(/^(Ste?)-/, "$1 ");
const fetes = {};
for (const [m, days] of Object.entries(src)) for (const [d, list] of Object.entries(days)) {
  const all = list.map(pretty);
  // les fêtes (Noël, Toussaint...) d'abord, puis les saints, trois noms au plus
  const feasts = all.filter((x) => !/^Ste? /.test(x)), saints = all.filter((x) => /^Ste? /.test(x));
  const shown = [...feasts.map((x) => x.charAt(0).toUpperCase() + x.slice(1)), ...saints].slice(0, 3);
  fetes[`${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`] = shown.join(", ");
}
writeFileSync(new URL("../public/data/fetes.json", import.meta.url), JSON.stringify({
  source: "Les saints et fêtes du calendrier, data.gouv.fr (Licence Ouverte / Open Licence Etalab)", fetes }));
console.log(Object.keys(fetes).length, "jours ;", fetes["12-08"], "|", fetes["12-25"], "|", fetes["05-01"]);
