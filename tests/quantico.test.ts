import test from "node:test";
import assert from "node:assert/strict";
import { parseBipPulls, parseDelving, parseBipStatus, countHeadlines, computeQuantum, quantumPillar, SIGQ, newsRatio, lin } from "../src/lib/quantico-calc";
import { PILLAR_WEIGHTS } from "../src/lib/tendencia";

const NOW = Math.floor(Date.parse("2026-12-16T12:00:00Z") / 1000);
const iso = (daysAgo: number) => new Date((NOW - daysAgo * 86400) * 1000).toISOString();

test("pesos somam 100% com o 7º pilar", () => {
  const s = Object.values(PILLAR_WEIGHTS).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(s - 1) < 1e-9); assert.equal(PILLAR_WEIGHTS.quantum, 0.05);
});
test("PRs do bips: só assuntos quânticos, com estado correto", () => {
  const prs = parseBipPulls([
    { number: 2406, title: "BIP 360: Minor change to P2MR witness", state: "closed", merged_at: iso(7), updated_at: iso(7), user: { login: "EthanHeilman" } },
    { number: 2407, title: "BIP 363: SHRINCS signature scheme", state: "open", merged_at: null, updated_at: iso(2), user: { login: "conduition" } },
    { number: 2000, title: "Fix typo in BIP 32", state: "open", merged_at: null, updated_at: iso(1), user: { login: "x" } },
    { number: 2410, title: "Add BIP: Hybrid ML-DSA-44", state: "closed", merged_at: null, updated_at: iso(5), user: { login: "y" } },
  ]);
  assert.deepEqual(prs.map((p) => [p.n, p.state]), [[2406, "merged"], [2407, "open"], [2410, "closed"]]);
  assert.deepEqual(parseBipPulls("lixo"), []);
});
test("Delving Bitcoin, status do BIP-360 e contagem de manchetes", () => {
  const t = parseDelving({ topics: [{ id: 1, title: "Why Bitcoin needs to move off secp256k1", slug: "why", posts_count: 75, last_posted_at: iso(1) }, { id: 2, title: "x", slug: "x", posts_count: 3 }] });
  assert.equal(t.length, 1); assert.equal(t[0].posts, 75); assert.match(t[0].url, /delvingbitcoin\.org\/t\/why\/1$/);
  assert.equal(parseBipStatus("  BIP: 360\n  Status: Draft\n"), 1); assert.equal(parseBipStatus("Status: Deployed"), 3); assert.equal(parseBipStatus("sem"), null);
  const c = countHeadlines([{ title: "A - Fonte1", at: NOW - 86400 }, { title: "A - Fonte2", at: NOW - 86400 }, { title: "B", at: NOW - 20 * 86400 }, { title: "C", at: NOW - 40 * 86400 }], NOW);
  assert.deepEqual(c, { n7: 1, n30: 2 });
});
test("regras: atividade alta é favorável; manchetes em pânico são desfavoráveis", () => {
  assert.ok(SIGQ.dev(0) < 0 && SIGQ.dev(12) > 0.7 && SIGQ.dev(100) === 1);
  assert.ok(SIGQ.news(1) === 0 && SIGQ.news(4) < -0.8 && SIGQ.news(0.2) > 0);
  assert.equal(newsRatio(3, 3), null);                       // poucas manchetes: não estima
  assert.ok(Math.abs((newsRatio(10, 30) as number) - 10 / 7) < 1e-9);
  assert.equal(lin(5, [[0, 0], [10, 1]]), 0.5);
});
test("pilar quântico: nota só nos dados que existem e fonte ausente nunca vira zero", () => {
  const n = 40, start = Math.floor(NOW / 86400) - (n - 1);
  const dates = Array.from({ length: n }, (_, i) => new Date((start + i) * 86400000).toISOString().slice(0, 10));
  const prs = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((i) => ({ number: i, title: "BIP360 quantum", state: i < 5 ? "merged" : "open", merged_at: i < 5 ? iso(i) : null, updated_at: iso(i), user: { login: "u" } }));
  const good = computeQuantum({ prs: parseBipPulls(prs), topics: parseDelving({ topics: Array.from({ length: 30 }, (_, i) => ({ id: i + 1, title: `t${i}`, slug: "s", posts_count: 5, last_posted_at: iso(2) })) }), news: { n7: 3, n30: 13 }, bip360: 1, oldestPrAt: NOW - 40 * 86400, nowSec: NOW });
  const p = quantumPillar({ start, n, dates, hist: new Map([[Math.floor(NOW / 86400), good]]), nowMs: NOW * 1000 });
  assert.ok(p.available && (p.score as number) > 55, String(p.score));
  assert.equal(p.vars.find((v) => v.id === "q_deadline")?.value, "46 dias");
  // sem GitHub nem Delving (campos nulos): variáveis indisponíveis, não zero
  const bad = JSON.parse(JSON.stringify({ ...good, prsActive: null, prsMerged: null, prsOpen: null, prWindowDays: 0, topics30: null, posts30: null }));
  const q = quantumPillar({ start, n, dates, hist: new Map([[Math.floor(NOW / 86400), bad]]), nowMs: NOW * 1000 });
  assert.equal(q.vars.find((v) => v.id === "q_dev")?.value, null); assert.equal(q.vars.find((v) => v.id === "q_topics")?.value, null);
});
