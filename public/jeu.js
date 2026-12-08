// Mots fléchés du jour : grille publiée par l'édition de 6h (data/mots/latest.json), progression gardée sur l'appareil
const KEY = "iq:mots:";
const esc = (s = "") => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const STEP = { r: [0, 1, 0, 1], d: [1, 0, 1, 0], rd: [0, 1, 1, 0], dr: [1, 0, 0, 1] }; // [départ dr, départ dc, pas dr, pas dc]
const ARROW = { r: "▸", d: "▾", rd: "↴", dr: "↳" };
const KEYS = ["AZERTYUIOP", "QSDFGHJKLM", "WXCVBN<"]; // clavier intégré : le clavier du téléphone ne s'ouvre jamais
const ARROW_TXT = { r: "→", d: "↓", rd: "→↓", dr: "↓→" };

let puzzle = null, loadErr = null, st = null, sel = { word: 0, idx: 0 };

export function jeuView() {
  return `<section class="jeu" id="jeu"><div class="card empty"><span class="big">🧩</span>Chargement de la grille…</div></section>`;
}

async function load() {
  try {
    const r = await fetch("data/mots/latest.json", { cache: "no-cache" });
    if (!r.ok) throw new Error(r.status);
    const p = await r.json();
    p.isDef = p.grid.map((row) => [...row].map((ch) => ch === "#"));
    p.words = p.clues.map((cl, i) => {
      const [a, b, sr, sc] = STEP[cl.dir];
      const cells = Array.from({ length: cl.len }, (_, k) => [cl.r + a + sr * k, cl.c + b + sc * k]);
      return { ...cl, i, cells, h: sc === 1 };
    });
    p.at = {}; // case -> mots qui la traversent
    p.words.forEach((w) => w.cells.forEach(([r, c]) => (p.at[r * p.width + c] ||= []).push(w.i)));
    puzzle = p; loadErr = null;
  } catch (e) { loadErr = e; }
}

function loadState() {
  const n = puzzle.width * puzzle.height;
  try { st = JSON.parse(localStorage.getItem(KEY + puzzle.date)); } catch { st = null; }
  if (!st || st.letters?.length !== n) st = { letters: " ".repeat(n), hints: [], wrong: [], solved: false, revealed: false };
  // on ne garde que les 7 dernières grilles
  const keys = Object.keys(localStorage).filter((k) => k.startsWith(KEY)).sort();
  keys.slice(0, Math.max(0, keys.length - 7)).forEach((k) => localStorage.removeItem(k));
}
const saveState = () => localStorage.setItem(KEY + puzzle.date, JSON.stringify(st));
const letterAt = (k) => st.letters[k].trim();
const setLetter = (k, ch) => { st.letters = st.letters.slice(0, k) + (ch || " ") + st.letters.slice(k + 1); st.wrong = st.wrong.filter((x) => x !== k); };
const solutionAt = (k) => puzzle.grid[Math.floor(k / puzzle.width)][k % puzzle.width];
const letterCells = () => puzzle.grid.flatMap((row, r) => [...row].map((ch, c) => (ch === "#" ? -1 : r * puzzle.width + c))).filter((k) => k >= 0);

export async function setupJeu(root) {
  if (!puzzle) await load();
  const el = root.querySelector("#jeu");
  if (!el) return;
  if (!puzzle) { el.innerHTML = `<div class="card empty"><span class="big">🧩</span>La grille du jour n'est pas encore disponible. Elle est préparée chaque matin avec l'édition de 6h.</div>`; return; }
  loadState();
  const first = puzzle.words.findIndex((w) => w.cells.some(([r, c]) => !letterAt(r * puzzle.width + c)));
  sel = { word: Math.max(0, first), idx: 0 };
  el.innerHTML = `
    <div class="jeu-head">
      <div><div class="kicker">🧩 Mots fléchés du jour</div><p class="muted small">${new Date(puzzle.date + "T12:00:00").toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" })} · ${puzzle.words.length} mots · <span id="jeu-prog"></span></p></div>
    </div>
    <div class="jeu-wrap">
      <div class="jeu-grid" id="jeu-grid" style="grid-template-columns:repeat(${puzzle.width},1fr)">${cellsHTML()}</div>
    </div>
    <div class="jeu-actions">
      <button class="btn" data-j="hint">💡 Indice</button>
      <button class="btn" data-j="check">✔︎ Vérifier</button>
      <button class="btn" data-j="clear">⌫ Effacer</button>
      <button class="btn" data-j="solve">👁 Solution</button>
    </div>
    <div id="jeu-done"></div>
    <div class="jeu-pad" id="jeu-pad">
      <div class="jeu-padbar"><div class="jeu-clue" id="jeu-clue" aria-live="polite"></div><button class="jeu-close" data-k="close" aria-label="Fermer le clavier">▾</button></div>
      ${KEYS.map((row) => `<div class="jeu-row">${[...row].map((ch) => ch === "<" ? `<button class="kb wide" data-k="back" aria-label="Effacer la lettre">⌫</button>` : `<button class="kb" data-k="${ch}">${ch}</button>`).join("")}</div>`).join("")}
    </div>
    <p class="muted small jeu-legal">Grille construite automatiquement à partir de la liste de mots Lexique 3.83 (lexique.org, CC BY-SA 4.0).${puzzle.ai ? " Définitions rédigées par IA, à vérifier en cas de doute." : ""} Définitions de secours : Wiktionnaire (CC BY-SA).</p>`;
  bind(el);
  paint();
}

function cellsHTML() {
  const { width: W, height: H } = puzzle;
  let html = "";
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
    const k = r * W + c;
    if (puzzle.isDef[r][c]) {
      const here = puzzle.words.filter((w) => w.r === r && w.c === c).sort((a, b) => (a.dir === "r" || a.dir === "rd" ? -1 : 1) - (b.dir === "r" || b.dir === "rd" ? -1 : 1));
      html += `<div class="jc def n${here.length}">${here.map((w) => `<button class="cl" data-w="${w.i}" aria-label="${esc(w.def)} (${w.len} lettres)"><span>${esc(w.def)}</span><i class="ar ar-${w.dir}">${ARROW[w.dir]}</i></button>`).join("")}</div>`;
    } else html += `<button class="jc let" data-k="${k}" aria-label="Case ligne ${r + 1}, colonne ${c + 1}"><span></span></button>`;
  }
  return html;
}

function curWord() { return puzzle.words[sel.word]; }
function curKey() { const [r, c] = curWord().cells[sel.idx]; return r * puzzle.width + c; }

function paint() {
  const el = document.getElementById("jeu");
  if (!el) return;
  const w = curWord(), active = new Set(w.cells.map(([r, c]) => r * puzzle.width + c)), cur = curKey();
  el.querySelectorAll(".jc.let").forEach((b) => {
    const k = +b.dataset.k;
    b.firstChild.textContent = letterAt(k);
    b.classList.toggle("in-word", active.has(k));
    b.classList.toggle("cur", k === cur);
    b.classList.toggle("wrong", st.wrong.includes(k));
    b.classList.toggle("hint", st.hints.includes(k));
  });
  el.querySelectorAll(".cl").forEach((b) => b.classList.toggle("active", +b.dataset.w === sel.word));
  document.getElementById("jeu-clue").innerHTML = `<b>${ARROW_TXT[w.dir]}</b> ${esc(w.def)} <span class="muted">(${w.len} lettres)</span>`;
  const cells = letterCells(), filled = cells.filter((k) => letterAt(k)).length;
  document.getElementById("jeu-prog").textContent = `${filled}/${cells.length} cases`;
  const done = document.getElementById("jeu-done");
  done.innerHTML = st.solved ? `<div class="card jeu-bravo">🎉 Bravo, grille terminée${st.hints.length ? ` (${st.hints.length} indice${st.hints.length > 1 ? "s" : ""})` : ""} ! Nouvelle grille demain matin.</div>`
    : st.revealed ? `<div class="card jeu-bravo">Solution affichée. Nouvelle grille demain matin.</div>` : "";
}

// clavier intégré ouvert : barre d'onglets masquée, la case active reste visible au-dessus du clavier
function focusInput() { document.body.classList.add("jeu-typing"); requestAnimationFrame(keepVisible); }
function closePad() { document.body.classList.remove("jeu-typing"); }
function keepVisible() {
  const cur = document.querySelector(".jc.let.cur"), pad = document.getElementById("jeu-pad");
  if (!cur) return;
  const r = cur.getBoundingClientRect();
  const bottomLimit = (document.body.classList.contains("jeu-typing") && pad ? pad.getBoundingClientRect().top : innerHeight) - 8;
  const topLimit = (document.querySelector(".topbar")?.getBoundingClientRect().bottom || 0) + 8;
  if (r.bottom > bottomLimit) scrollBy({ top: r.bottom - bottomLimit, behavior: "smooth" });
  else if (r.top < topLimit) scrollBy({ top: r.top - topLimit, behavior: "smooth" });
}

function select(k, toggle) {
  const ws = puzzle.at[k] || [];
  if (!ws.length) return;
  let wi = ws.includes(sel.word) ? sel.word : ws.find((i) => puzzle.words[i].h === curWord().h) ?? ws[0];
  if (toggle && ws.length > 1) wi = ws.find((i) => i !== sel.word) ?? wi;
  sel = { word: wi, idx: puzzle.words[wi].cells.findIndex(([r, c]) => r * puzzle.width + c === k) };
  paint();
}

function nextWord(delta = 1) {
  const n = puzzle.words.length;
  for (let s = 1; s <= n; s++) {
    const wi = (sel.word + delta * s + n * 2) % n, w = puzzle.words[wi];
    const empty = w.cells.findIndex(([r, c]) => !letterAt(r * puzzle.width + c));
    if (empty >= 0) { sel = { word: wi, idx: empty }; return; }
  }
}

function typeLetter(ch) {
  if (st.revealed) return;
  setLetter(curKey(), ch);
  const w = curWord();
  if (sel.idx < w.cells.length - 1) sel.idx++;
  else nextWord();
  checkSolved(); saveState(); paint();
}
function backspace() {
  if (st.revealed) return;
  if (letterAt(curKey())) setLetter(curKey(), "");
  else if (sel.idx > 0) { sel.idx--; setLetter(curKey(), ""); }
  saveState(); paint();
}
function checkSolved() {
  const cells = letterCells();
  if (!st.revealed && cells.every((k) => letterAt(k) === solutionAt(k))) st.solved = true;
}
function move(dr, dc) {
  const [r, c] = curWord().cells[sel.idx];
  for (let rr = r + dr, cc = c + dc; rr >= 0 && cc >= 0 && rr < puzzle.height && cc < puzzle.width; rr += dr, cc += dc) {
    if (!puzzle.isDef[rr][cc]) { const k = rr * puzzle.width + cc; const want = dc !== 0; const ws = puzzle.at[k] || []; const wi = ws.find((i) => puzzle.words[i].h === want) ?? ws[0]; sel = { word: wi, idx: puzzle.words[wi].cells.findIndex(([a, b]) => a * puzzle.width + b === k) }; paint(); return; }
  }
}

let armed = null;
function confirmTap(btn, label, fn) {
  if (armed === btn) { armed = null; btn.textContent = btn.dataset.label; fn(); return; }
  if (armed) armed.textContent = armed.dataset.label;
  armed = btn; btn.dataset.label = btn.textContent; btn.textContent = label;
  setTimeout(() => { if (armed === btn) { armed = null; btn.textContent = btn.dataset.label; } }, 3000);
}

// clavier physique (ordinateur, clavier Bluetooth) : écouté sur toute la page tant que la grille est affichée
document.addEventListener("keydown", (e) => {
  if (!puzzle || !st || !document.getElementById("jeu") || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target.closest?.("input, textarea, select, dialog")) return;
  const map = { ArrowRight: [0, 1], ArrowLeft: [0, -1], ArrowDown: [1, 0], ArrowUp: [-1, 0] };
  const ch = e.key.length === 1 ? e.key.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase() : "";
  if (/^[A-Z]$/.test(ch)) { e.preventDefault(); typeLetter(ch); }
  else if (e.key === "Backspace") { e.preventDefault(); backspace(); }
  else if (map[e.key]) { e.preventDefault(); move(...map[e.key]); }
  else if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); nextWord(e.shiftKey ? -1 : 1); paint(); }
  else if (e.key === " ") { e.preventDefault(); select(curKey(), true); }
  else if (e.key === "Escape") closePad();
  else return;
  requestAnimationFrame(keepVisible);
});

function bind(el) {
  el.querySelector("#jeu-grid").addEventListener("click", (e) => {
    const cl = e.target.closest(".cl");
    if (cl) { const w = puzzle.words[+cl.dataset.w]; const empty = w.cells.findIndex(([r, c]) => !letterAt(r * puzzle.width + c)); sel = { word: w.i, idx: Math.max(0, empty) }; paint(); focusInput(); return; }
    const b = e.target.closest(".jc.let");
    if (b) { const k = +b.dataset.k; select(k, k === curKey()); focusInput(); }
  });
  el.querySelector("#jeu-pad").addEventListener("click", (e) => {
    const k = e.target.closest("[data-k]")?.dataset.k;
    if (!k) return;
    if (k === "close") closePad();
    else if (k === "back") backspace();
    else typeLetter(k);
    requestAnimationFrame(keepVisible);
  });
  el.querySelector("#jeu-pad").addEventListener("pointerdown", (e) => e.preventDefault()); // pas de sélection ni de zoom au double appui
  el.querySelector(".jeu-actions").addEventListener("click", (e) => {
    const b = e.target.closest("[data-j]");
    if (!b) return;
    const toast = (m) => { const t = document.getElementById("toast"); if (t) { t.textContent = m; t.classList.add("show"); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("show"), 2200); } };
    const act = b.dataset.j;
    if (act === "hint") {
      if (st.revealed) return;
      let k = curKey();
      if (letterAt(k) === solutionAt(k)) { const w = curWord(); const miss = w.cells.map(([r, c]) => r * puzzle.width + c).find((x) => letterAt(x) !== solutionAt(x)); if (miss === undefined) { toast("Ce mot est déjà juste"); return; } k = miss; }
      setLetter(k, solutionAt(k)); if (!st.hints.includes(k)) st.hints.push(k);
      checkSolved(); saveState(); paint(); focusInput();
    }
    if (act === "check") {
      const cells = letterCells().filter((k) => letterAt(k));
      st.wrong = cells.filter((k) => letterAt(k) !== solutionAt(k));
      saveState(); paint();
      toast(st.wrong.length ? `${st.wrong.length} lettre${st.wrong.length > 1 ? "s" : ""} à revoir (en rouge)` : cells.length ? "Tout est juste pour l'instant 👍" : "La grille est vide");
    }
    if (act === "clear") confirmTap(b, "Effacer tout ?", () => { st = { letters: " ".repeat(st.letters.length), hints: [], wrong: [], solved: false, revealed: false }; sel = { word: 0, idx: 0 }; saveState(); paint(); });
    if (act === "solve") confirmTap(b, "Afficher ?", () => { letterCells().forEach((k) => setLetter(k, solutionAt(k))); st.wrong = []; st.revealed = true; saveState(); paint(); });
  });
}
