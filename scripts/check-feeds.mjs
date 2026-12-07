// Vérifie que des flux RSS répondent : node scripts/check-feeds.mjs [url ...] (sans argument : ceux de sources.json)
import { readFile } from "node:fs/promises";
const UA = "Mozilla/5.0 (compatible; Percolateur/1.0; +https://github.com)";
let urls = process.argv.slice(2);
if (!urls.length) urls = JSON.parse(await readFile(new URL("../sources.json", import.meta.url), "utf8")).categories.flatMap((c) => c.feeds.map((f) => f.url));
await Promise.all(urls.map(async (u) => {
  try {
    const r = await fetch(u, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(20000), redirect: "follow" });
    const t = await r.text();
    const n = (t.match(/<item\b/gi) || t.match(/<entry\b/gi) || []).length;
    const last = (t.match(/<(pubDate|published|updated)>([^<]+)</i) || [])[2] || "";
    console.log(`${r.ok && n ? "OK " : "ERR"} ${r.status} ${String(n).padStart(3)} items  ${last.slice(0, 25).padEnd(25)} ${u}${r.url !== u ? " -> " + r.url : ""}`);
  } catch (e) { console.log(`ERR ${e.message}  ${u}`); }
}));
