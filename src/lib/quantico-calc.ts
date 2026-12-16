import { clamp, nf, nulls, pillarFrom, v, type Pillar, type VarDef } from "./tendencia";
import type { Series } from "./onchain-calc";
import { QUANTUM } from "./news";

/**
 * 7º pilar: Pós-quântico. Mede, com dados públicos e gratuitos, o quanto o ecossistema do Bitcoin está se mexendo para se defender
 * da computação quântica (propostas de BIP no GitHub, discussão técnica no Delving Bitcoin) e a pressão das manchetes.
 * É um termômetro de PREPARAÇÃO e ATENÇÃO, não uma previsão de quando (ou se) um computador quântico quebraria a criptografia:
 * a própria página de referência (bitcoin.com.br/pos-quantico) diz que não há ataque conhecido e não dá ano para o "Q-day".
 * Limiares por julgamento, sem calibração e sem backtest.
 */

/** Prazo da declaração conjunta de 3 dez 2026 (9 desenvolvedores) para os rascunhos: 31 jan 2027. Dado fixo da página de referência. */
export const DRAFT_DEADLINE_UTC = Date.UTC(2027, 0, 31);

export interface BipPr { n: number; title: string; state: "open" | "closed" | "merged"; user: string; at: number; url: string }
export interface DelvTopic { id: number; title: string; posts: number; at: number; url: string }
export interface QuantumNow {
  at: number;
  prsActive: number; prsMerged: number; prsOpen: number; prWindowDays: number;
  topics30: number; posts30: number;
  news7: number | null; news30: number | null;
  bip360: number | null; // 1 Draft · 2 Complete · 3 Deployed · 0 encerrado
  recentPrs: BipPr[]; recentTopics: DelvTopic[];
  /** Manchetes das últimas 36 h que parecem relatar um ataque quântico consumado (palavras-chave; pode dar falso alarme). */
  hot?: { title: string; url: string; at: number }[];
}

const DAY = 86400;
const sec = (iso: unknown): number | null => { const t = typeof iso === "string" ? Date.parse(iso) : NaN; return Number.isFinite(t) ? Math.floor(t / 1000) : null; };
const str = (x: unknown) => (typeof x === "string" ? x : "");

/** PRs do repositório bitcoin/bips (resposta da API do GitHub) cujo título trata de assunto quântico. */
export function parseBipPulls(json: unknown): BipPr[] {
  if (!Array.isArray(json)) return [];
  const out: BipPr[] = [];
  for (const p of json as Record<string, unknown>[]) {
    const title = str(p.title), n = typeof p.number === "number" ? p.number : NaN;
    const at = sec(p.updated_at);
    if (!title || !Number.isFinite(n) || at === null || !QUANTUM.test(title)) continue;
    const state = p.merged_at ? "merged" : p.state === "closed" ? "closed" : "open";
    out.push({ n, title, state, user: str((p.user as Record<string, unknown> | undefined)?.login), at, url: `https://github.com/bitcoin/bips/pull/${n}` });
  }
  return out;
}

/** Tópicos do Delving Bitcoin (Discourse, search.json) que mencionam quântico. */
export function parseDelving(json: unknown): DelvTopic[] {
  const topics = (json as { topics?: unknown })?.topics;
  if (!Array.isArray(topics)) return [];
  const out: DelvTopic[] = [];
  for (const t of topics as Record<string, unknown>[]) {
    const id = typeof t.id === "number" ? t.id : NaN, title = str(t.title);
    const at = sec(t.last_posted_at) ?? sec(t.created_at);
    const posts = typeof t.posts_count === "number" ? t.posts_count : 0;
    if (!Number.isFinite(id) || !title || at === null) continue;
    out.push({ id, title, posts, at, url: `https://delvingbitcoin.org/t/${typeof t.slug === "string" ? t.slug : "topic"}/${id}` });
  }
  return out;
}

/** "Status:" do cabeçalho do BIP-360 (texto bruto do arquivo no GitHub). */
export function parseBipStatus(text: string): number | null {
  const m = text.match(/^\s*Status:\s*(\w+)/im)?.[1]?.toLowerCase();
  if (!m) return null;
  if (m === "draft") return 1;
  if (m === "complete" || m === "proposed") return 2;
  if (m === "deployed" || m === "final" || m === "active") return 3;
  if (m === "withdrawn" || m === "rejected" || m === "closed" || m === "replaced" || m === "obsolete") return 0;
  return null;
}

/** Contagem de manchetes quânticas (sem repetir título) nos últimos 7 e 30 dias. */
export function countHeadlines(items: { title: string; at: number }[], nowSec: number): { n7: number; n30: number } {
  const seen = new Set<string>();
  let n7 = 0, n30 = 0;
  for (const it of items) {
    const k = it.title.toLowerCase().replace(/\s*-\s*[^-]+$/, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    if (it.at >= nowSec - 30 * DAY) n30++;
    if (it.at >= nowSec - 7 * DAY) n7++;
  }
  return { n7, n30 };
}

export function computeQuantum(a: { prs: BipPr[]; topics: DelvTopic[]; news: { n7: number; n30: number } | null; bip360: number | null; oldestPrAt: number | null; nowSec: number; hot?: { title: string; url: string; at: number }[] }): QuantumNow {
  const now = a.nowSec, cut = now - 30 * DAY;
  const win = a.oldestPrAt === null ? 0 : Math.min(30, Math.max(0, Math.floor((now - a.oldestPrAt) / DAY)));
  const act = a.prs.filter((p) => p.at >= cut);
  const tp = a.topics.filter((t) => t.at >= cut);
  return {
    at: now * 1000, prsActive: act.length, prsMerged: act.filter((p) => p.state === "merged").length, prsOpen: a.prs.filter((p) => p.state === "open").length, prWindowDays: win,
    topics30: tp.length, posts30: tp.reduce((s, t) => s + t.posts, 0), news7: a.news?.n7 ?? null, news30: a.news?.n30 ?? null, bip360: a.bip360,
    recentPrs: [...a.prs].sort((x, y) => y.at - x.at).slice(0, 8), recentTopics: [...a.topics].sort((x, y) => y.at - x.at).slice(0, 8), hot: a.hot ?? [],
  };
}

/** Interpolação linear por pontos (x crescente), com teto e piso nas pontas. */
export function lin(x: number, pts: [number, number][]): number {
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) if (x <= pts[i][0]) { const [x0, y0] = pts[i - 1], [x1, y1] = pts[i]; return clamp(y0 + ((x - x0) / (x1 - x0)) * (y1 - y0)); }
  return pts[pts.length - 1][1];
}
export const SIGQ = {
  dev: (n: number) => lin(n, [[0, -0.6], [4, 0], [12, 0.8], [25, 1]]),
  merged: (n: number) => lin(n, [[0, -0.3], [1, 0.2], [3, 0.8], [6, 1]]),
  delving: (n: number) => lin(n, [[0, -0.5], [8, 0], [25, 0.8], [50, 1]]),
  /** manchetes: ritmo semanal agora ÷ média semanal dos 30 dias. Muito acima da média = pressão de medo. */
  news: (r: number) => lin(r, [[0.5, 0.3], [1, 0], [2, -0.5], [4, -0.9]]),
};
export const newsRatio = (n7: number | null, n30: number | null): number | null => (n7 === null || n30 === null || n30 < 5 ? null : n7 / Math.max(1e-9, (n30 * 7) / 30));
const BIP_LABEL: Record<number, string> = { 0: "encerrado", 1: "Draft (rascunho)", 2: "Complete", 3: "Deployed (em uso)" };

export interface QuantumInput { start: number; n: number; dates: string[]; hist: Map<number, QuantumNow>; nowMs?: number }

const fieldSeries = (hist: Map<number, QuantumNow>, start: number, n: number, f: (m: QuantumNow) => number | null): Series => {
  const out = nulls(n);
  for (const [d, m] of [...hist].sort((a, b) => a[0] - b[0])) { const i = Math.min(d - start, n - 1); if (i >= 0) out[i] = f(m) ?? null; }
  return out;
};

export function quantumPillar(inp: QuantumInput): Pillar {
  const { start, n } = inp;
  const G1 = "Defesa em andamento (BIPs no GitHub)", G2 = "Discussão técnica (Delving Bitcoin)", G3 = "Atenção e urgência", G4 = "Marcos";
  const f = (g: (m: QuantumNow) => number | null) => fieldSeries(inp.hist, start, n, g);
  const defs: VarDef[] = [];
  defs.push(v("q_dev", "PRs de BIPs sobre quântica com movimento em 30 dias", G1, 1, "0 = −0,6 (parado); 4 = neutro; 12 = +0,8; 25 ou mais = +1", f((m) => (m.prWindowDays >= 14 ? m.prsActive : null)), SIGQ.dev, (x) => nf(0)(x)));
  defs.push(v("q_merged", "PRs quânticos mesclados em 30 dias", G1, 0.5, "0 = −0,3; 1 = +0,2; 3 = +0,8; 6 ou mais = +1", f((m) => (m.prWindowDays >= 14 ? m.prsMerged : null)), SIGQ.merged, (x) => nf(0)(x)));
  defs.push(v("q_open", "PRs quânticos abertos agora", G1, 0, "informativo", f((m) => (m.prWindowDays >= 14 ? m.prsOpen : null)), null, (x) => nf(0)(x)));
  defs.push(v("q_topics", "Tópicos quânticos ativos no Delving Bitcoin em 30 dias", G2, 0.5, "0 = −0,5; 8 = neutro; 25 = +0,8; 50 ou mais = +1", f((m) => m.topics30), SIGQ.delving, (x) => nf(0)(x)));
  defs.push(v("q_posts", "Mensagens nesses tópicos", G2, 0, "informativo", f((m) => m.posts30), null, (x) => nf(0)(x)));
  const ratio = f((m) => newsRatio(m.news7, m.news30));
  defs.push(v("q_news", "Manchetes quânticas: ritmo dos últimos 7 dias ÷ média semanal de 30 dias", G3, 0.5, "1 = normal; 2 = pressão (−0,5); 4 ou mais = pânico (−0,9); abaixo de 0,5 = calmaria (+0,3). Mede atenção, não a ameaça real", ratio, SIGQ.news, (x) => nf(2)(x)));
  defs.push(v("q_n7", "Manchetes quânticas nos últimos 7 dias", G3, 0, "informativo (Google Notícias PT e EN)", f((m) => m.news7), null, (x) => nf(0)(x)));
  const status = f((m) => m.bip360);
  defs.push(v("q_bip360", "Status do BIP-360 (P2MR, resistente a computador quântico)", G4, 0, "informativo: Draft → Complete → Deployed", status, null, (x) => BIP_LABEL[x] ?? "desconhecido"));
  const days = Math.ceil((DRAFT_DEADLINE_UTC - (inp.nowMs ?? Date.now())) / 86400000);
  const dl = nulls(n); dl[n - 1] = days;
  defs.push(v("q_deadline", "Dias até o prazo dos rascunhos (31/01/2027)", G4, 0, "informativo: prazo da declaração conjunta de 3/12/2026 (dado fixo da página bitcoin.com.br/pos-quantico)", dl, null, (x) => (x >= 0 ? `${nf(0)(x)} dias` : "prazo vencido")));
  const notEv = [
    { label: "Oferta de BTC com chave pública exposta (P2PK, endereços reutilizados)", why: "não há fonte gratuita em formato de dados; só manchetes (por exemplo, lista da Arkham com 14,1 milhões de endereços)" },
    { label: "Quando um computador quântico poderia quebrar a criptografia (Q-day)", why: "ninguém sabe; a página de referência não dá ano e diz que não há ataque conhecido" },
    { label: "Qualidade técnica das propostas", why: "só contamos atividade e status, não julgamos o mérito" },
  ];
  return pillarFrom("quantum", "Pós-quântico: preparação e atenção", defs, inp.dates, notEv, 0.4);
}

const HOT_ACTION = /quebr|hack|crack|broke|breach|exploit|stolen|roub|drena|drain|comprometid/i;
const HOT_TARGET = /ecdsa|secp256k1|schnorr|chave privada|private key|bitcoin|btc|criptografia/i;
/** Manchetes das últimas 36 h que juntam "quântico" + ação de ataque + alvo (Bitcoin/criptografia). Regra por palavras-chave: pode dar falso alarme. */
export function hotHeadlines(items: { title: string; url: string; at: number }[], nowSec: number): { title: string; url: string; at: number }[] {
  const seen = new Set<string>();
  const out: { title: string; url: string; at: number }[] = [];
  for (const it of items) {
    if (it.at < nowSec - 36 * 3600 || !QUANTUM.test(it.title) || !HOT_ACTION.test(it.title) || !HOT_TARGET.test(it.title)) continue;
    if (seen.has(it.url)) continue;
    seen.add(it.url); out.push({ title: it.title, url: it.url, at: it.at });
  }
  return out.sort((a, b) => b.at - a.at).slice(0, 3);
}
