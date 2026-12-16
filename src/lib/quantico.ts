import { cached, fetchJson } from "./market";
import { db } from "./db";
import { fetchFeed, gnews, gnewsEn } from "./news";
import { computeQuantum, countHeadlines, hotHeadlines, parseBipPulls, parseBipStatus, parseDelving, type QuantumNow } from "./quantico-calc";

/**
 * Medições em tempo real do tema pós-quântico, só com fontes públicas e gratuitas (as mesmas que a página bitcoin.com.br/pos-quantico
 * acompanha): API do GitHub (repositório bitcoin/bips), Delving Bitcoin (Discourse) e manchetes do Google Notícias. Cache de 15 minutos.
 * Cada fonte falha sozinha: o que não responde fica "indisponível" e nunca vira zero.
 */
const GH = "https://api.github.com/repos/bitcoin/bips";
const GH_HEADERS = { accept: "application/vnd.github+json" };

export function getQuantumNow() {
  return cached<QuantumNow>("quantum:now:v2", 15 * 60, async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const [pulls, delv, status, newsPt, newsEn] = await Promise.allSettled([
      Promise.all([1, 2, 3].map((page) => fetchJson<unknown>(`${GH}/pulls?state=all&sort=updated&direction=desc&per_page=100&page=${page}`, { headers: GH_HEADERS }, 20000))),
      fetchJson<unknown>(`https://delvingbitcoin.org/search.json?q=${encodeURIComponent("quantum order:latest_topic")}`, {}, 20000),
      fetch("https://raw.githubusercontent.com/bitcoin/bips/master/bip-0360.mediawiki", { signal: AbortSignal.timeout(15000), headers: { "user-agent": "cr2fa-lab/0.1" } }).then((r) => (r.ok ? r.text() : Promise.reject(new Error(`HTTP ${r.status}`)))),
      fetchFeed(gnews("bitcoin quântico OR \"pós-quântico\" OR \"pós-quântica\" OR \"computação quântica\" bitcoin when:30d", "Google Notícias")),
      fetchFeed(gnewsEn("bitcoin quantum OR \"post-quantum\" OR BIP-360 when:30d", "Google News (EN)")),
    ]);
    if (pulls.status === "rejected" && delv.status === "rejected") throw new Error("GitHub e Delving Bitcoin sem resposta");
    let prs: ReturnType<typeof parseBipPulls> = [];
    let oldest: number | null = null;
    if (pulls.status === "fulfilled") {
      const all = pulls.value.flatMap((p) => (Array.isArray(p) ? (p as { updated_at?: string }[]) : []));
      prs = parseBipPulls(all);
      const ts = all.map((p) => Date.parse(p.updated_at ?? "")).filter((t) => Number.isFinite(t));
      oldest = ts.length ? Math.floor(Math.min(...ts) / 1000) : null;
    }
    const topics = delv.status === "fulfilled" ? parseDelving(delv.value) : [];
    const items = [...(newsPt.status === "fulfilled" ? newsPt.value : []), ...(newsEn.status === "fulfilled" ? newsEn.value : [])];
    const news = newsPt.status === "fulfilled" || newsEn.status === "fulfilled" ? countHeadlines(items, nowSec) : null;
    const res = computeQuantum({ prs, topics, news, bip360: status.status === "fulfilled" ? parseBipStatus(status.value) : null, oldestPrAt: oldest, nowSec, hot: hotHeadlines(items, nowSec) });
    // fonte que não respondeu: não deixa contagem 0 parecer dado real
    if (pulls.status === "rejected") { res.prsActive = NaN; res.prsMerged = NaN; res.prsOpen = NaN; res.prWindowDays = 0; }
    if (delv.status === "rejected") { res.topics30 = NaN; res.posts30 = NaN; }
    return JSON.parse(JSON.stringify(res, (_k, x) => (typeof x === "number" && !Number.isFinite(x) ? null : x))) as QuantumNow;
  });
}

const PREFIX = "quantum:hist:";
export function saveQuantumDay(d: number, m: QuantumNow) {
  db().prepare("INSERT INTO cache (key, value, fetched_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, fetched_at = excluded.fetched_at").run(`${PREFIX}${d}`, JSON.stringify(m), Math.floor(Date.now() / 1000));
}
export function loadQuantumHist(): Map<number, QuantumNow> {
  const rows = db().prepare("SELECT key, value FROM cache WHERE key LIKE ?").all(`${PREFIX}%`) as { key: string; value: string }[];
  const out = new Map<number, QuantumNow>();
  for (const r of rows) { try { out.set(Number(r.key.slice(PREFIX.length)), JSON.parse(r.value) as QuantumNow); } catch { /* linha corrompida: ignora */ } }
  return out;
}
