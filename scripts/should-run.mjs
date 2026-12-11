// Décide si une édition planifiée doit partir : vers 6h00 et 15h30 (heure de Paris), une seule fois par créneau.
// GitHub planifie en UTC et retarde (ou saute) souvent les tâches à l'heure pile : le workflow se réveille
// toutes les 20 minutes et ce script ne laisse passer que le premier réveil d'un créneau.
// Un créneau s'ouvre 15 minutes avant l'heure prévue et reste ouvert jusqu'au suivant (rattrapage si GitHub a sauté un réveil).
import { readFile } from "node:fs/promises";
const SLOTS = [6 * 60, 15 * 60 + 30]; // 6h00 et 15h30, en minutes depuis minuit (heure de Paris)
const EARLY = 15; // minutes d'avance tolérées
const paris = (d) => Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d).map((p) => [p.type, p.value]));
const mins = (p) => +p.hour * 60 + +p.minute;
const now = paris(new Date());
const m = mins(now);
const slot = SLOTS.filter((s) => m >= s - EARLY).pop(); // dernier créneau ouvert aujourd'hui
let run = slot !== undefined;
if (run) {
  try {
    const last = JSON.parse(await readFile(new URL("../public/data/latest.json", import.meta.url), "utf8")).generatedAt;
    const p = paris(new Date(last));
    if (p.year === now.year && p.month === now.month && p.day === now.day && mins(p) >= slot - EARLY) run = false;
  } catch {}
}
console.log(`Heure de Paris : ${now.hour}h${now.minute}, créneau : ${slot === undefined ? "aucun" : `${Math.floor(slot / 60)}h${String(slot % 60).padStart(2, "0")}`}, édition : ${run ? "oui" : "non"}`);
console.log(`run=${run}`);
