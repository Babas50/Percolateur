// Décide si une édition planifiée doit partir : à 6h, 12h et 18h (heure de Paris), une seule fois par créneau.
// GitHub planifie en UTC et peut retarder les tâches : le workflow se déclenche à deux heures UTC par créneau
// (pour couvrir l'heure d'été et d'hiver) et ce script ne laisse passer que la première dans le créneau.
import { readFile } from "node:fs/promises";
const SLOTS = [6, 12, 18];
const paris = (d) => Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(d).map((p) => [p.type, p.value]));
const now = paris(new Date());
const h = +now.hour;
const slot = SLOTS.filter((s) => h >= s && h - s <= 1).pop();
let run = slot !== undefined;
if (run) {
  try {
    const last = JSON.parse(await readFile(new URL("../public/data/latest.json", import.meta.url), "utf8")).generatedAt;
    const p = paris(new Date(last));
    if (p.year === now.year && p.month === now.month && p.day === now.day && +p.hour >= slot) run = false;
  } catch {}
}
console.log(`Heure de Paris : ${h}h, créneau : ${slot ?? "aucun"}, édition : ${run ? "oui" : "non"}`);
console.log(`run=${run}`);
