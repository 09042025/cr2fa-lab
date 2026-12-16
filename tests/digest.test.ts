import test from "node:test";
import assert from "node:assert/strict";
import { btcDrop, urgentFindings, dailyEmail, urgentEmail } from "../src/lib/digest-calc";
import { hotHeadlines, computeQuantum } from "../src/lib/quantico-calc";

const NOW = Math.floor(Date.parse("2026-12-16T11:00:00Z") / 1000);
const candles = Array.from({ length: 60 }, (_, i) => { const t = NOW - (60 - i) * 3600; return [t, 100000 - i, 0, 0, 0, 0, 0, 0]; });

test("queda em 24 h: usa a vela de ~24 h atrás e não inventa sem vela próxima", () => {
  const d = btcDrop(candles, 94000, NOW)!;
  assert.ok(d.pct < -0.05 && d.pct > -0.07, String(d.pct));
  assert.equal(btcDrop(candles.slice(40), 94000, NOW), null);   // sem vela perto de 24 h atrás
  assert.equal(btcDrop(null, 94000, NOW), null); assert.equal(btcDrop(candles, null, NOW), null);
});
test("alerta urgente: queda de 5% ou mais, manchete de ataque e pico de manchetes; calmaria não alerta", () => {
  const calm = urgentFindings({ drop: { pct: -0.02, ref: 100000 }, spot: 98000, quantum: computeQuantum({ prs: [], topics: [], news: { n7: 2, n30: 9 }, bip360: 1, oldestPrAt: null, nowSec: NOW }) });
  assert.deepEqual(calm, []);
  const f = urgentFindings({ drop: { pct: -0.061, ref: 100000 }, spot: 93900, quantum: null });
  assert.equal(f.length, 1); assert.equal(f[0].kind, "btc"); assert.match(f[0].title, /6,1%/);
  const spike = urgentFindings({ drop: null, spot: null, quantum: computeQuantum({ prs: [], topics: [], news: { n7: 20, n30: 20 }, bip360: 1, oldestPrAt: null, nowSec: NOW }) });
  assert.equal(spike[0].kind, "quantum"); assert.match(spike[0].detail, /atenção, não a existência/);
  const hot = hotHeadlines([
    { title: "Quantum computer breaks ECDSA, Bitcoin keys stolen", url: "https://x/1", at: NOW - 3600 },
    { title: "Coinbase quantum upgrade planned for Bitcoin", url: "https://x/2", at: NOW - 3600 },
    { title: "Quantum hack on Bitcoin wallet", url: "https://x/3", at: NOW - 60 * 3600 },
  ], NOW);
  assert.deepEqual(hot.map((h) => h.url), ["https://x/1"]);
  const q = urgentFindings({ drop: null, spot: null, quantum: computeQuantum({ prs: [], topics: [], news: null, bip360: null, oldestPrAt: null, nowSec: NOW, hot }) });
  assert.equal(q[0].links[0].url, "https://x/1"); assert.match(q[0].detail, /falso alarme/);
});
test("e-mails: conteúdo, marcação de teste e escape de HTML", () => {
  const d = dailyEmail("Emerson Niza", { score: 39, band: "Baixa", meaning: "Os pilares divergem.", why: ["a <b>"], pillars: [{ label: "On-chain", score: 81, band: "Alta forte" }, { label: "Derivativos", score: null, band: null }], btc: { usd: 94000, pct24: -0.03 }, quantum: { prsActive: 12, topics30: null, news7: 5 } }, "https://app.example", true);
  assert.match(d.subject, /^\[TESTE\] Resumo do dia/); assert.match(d.text, /Olá, Emerson!/); assert.match(d.text, /Derivativos: indisponível/); assert.match(d.text, /−3,0% em 24 h/); assert.match(d.text, /Delving Bitcoin|tópicos no Delving Bitcoin/);
  assert.ok(d.html.includes("a &lt;b&gt;") && !d.html.includes("<b>a <b>"));
  const u = urgentEmail("Ana", [{ kind: "btc", title: "Bitcoin caiu 6,1% em 24 horas", detail: "x", links: [{ label: "L", url: "https://x" }] }], "https://app.example");
  assert.match(u.subject, /^\[URGENTE\] Bitcoin caiu/); assert.ok(!u.subject.includes("TESTE"));
});

import { getPrefs, setPrefs } from "../src/lib/digest";
test("preferências: administrador começa ligado, os demais desligados, e o que o usuário salva vale", () => {
  assert.deepEqual(getPrefs({ id: 9001, role: "admin" }), { daily: true, urgent: true });
  assert.deepEqual(getPrefs({ id: 9002, role: "user" }), { daily: false, urgent: false });
  setPrefs(9001, { daily: false, urgent: true });
  assert.deepEqual(getPrefs({ id: 9001, role: "admin" }), { daily: false, urgent: true });
  setPrefs(9002, { daily: true, urgent: false });
  assert.deepEqual(getPrefs({ id: 9002, role: "user" }), { daily: true, urgent: false });
});
