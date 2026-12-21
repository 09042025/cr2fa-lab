import test from "node:test";
import assert from "node:assert/strict";
import { btcDrop, urgentFindings, dailyEmail, urgentEmail, changesOf, rotationOf } from "../src/lib/digest-calc";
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
test("e-mail diário mostra o que mudou: RSI, MVRV, nota dos pilares e rotação de capital", () => {
  const vars = [
    { id: "rsi_d", label: "RSI 14 diário", weight: 1, available: true, value: "48,1", prev1: "54,2", signal: -0.1, sig1: 0.2 },
    { id: "mvrv", label: "MVRV", weight: 1, available: true, value: "2,10", prev1: "2,10", signal: 0.3, sig1: 0.3 },
    { id: "macd", label: "MACD <b>", weight: 1, available: true, value: "−120", prev1: "30", signal: -0.6, sig1: 0.1 },
    { id: "bb", label: "Bandas de Bollinger", weight: 1, available: true, value: "0,4", prev1: "0,41", signal: 0.01, sig1: 0.0 },
    { id: "info", label: "Informativo", weight: 0, available: true, value: "1", prev1: "5", signal: 0, sig1: 1 },
  ];
  const ta = changesOf(vars, ["rsi_d"]), ch = changesOf(vars, ["mvrv"]);
  assert.deepEqual(ta.key.map((c) => c.label), ["RSI 14 diário"]);
  assert.deepEqual(ta.movers.map((c) => c.label), ["MACD <b>"]);   // só quem mudou o sinal em 0,05 ou mais e pontua
  assert.equal(ch.key[0].now, "2,10");
  const rot = rotationOf({ from: "2026-11-20", to: "2026-12-20", rows: [
    { id: "whale", label: "Baleias", btc: 5000, usdMi: 450 }, { id: "shark", label: "Tubarões", btc: -7000, usdMi: -630 },
    { id: "retail", label: "Varejo", btc: -300, usdMi: -27 }, { id: "exch", label: "Corretoras", btc: -2000, usdMi: -180 }] })!;
  assert.deepEqual(rot.out, ["Tubarões: −7.000 BTC (−630 US$ mi)", "Varejo: −300 BTC (−27 US$ mi)"]); assert.deepEqual(rot.into, ["Baleias: +5.000 BTC (+450 US$ mi)"]);
  assert.match(rot.exchange ?? "", /saíram 2\.000 BTC \(saques: favorável\)/);
  const d = dailyEmail("Emerson Niza", { score: 39, band: "Baixa", prevScore: 42, meaning: "Os pilares divergem.", why: ["a <b>"],
    pillars: [{ label: "Análise técnica", score: 14, band: "Baixa forte", prevScore: 20, asOf: "2026-12-20", prevAsOf: "2026-12-19", key: ta.key, movers: ta.movers }, { label: "On-chain", score: 79, band: "Alta", prevScore: 81, asOf: "2026-12-19", prevAsOf: "2026-12-18", key: ch.key, movers: [] }, { label: "Derivativos", score: null, band: null, prevScore: null, asOf: null, prevAsOf: null, key: [], movers: [] }],
    rotation: rot, btc: { usd: 94000, pct24: -0.03 }, quantum: { prsActive: 12, topics30: null, news7: 5 } }, "https://app.example", true);
  assert.match(d.subject, /^\[TESTE\] Resumo do dia - Bitcoin Intelligence: 39 \(Baixa\), ▼−3,0$/);
  assert.match(d.text, /Olá, Emerson!/); assert.match(d.text, /dia anterior: 42; ▼ −3,0/);
  assert.match(d.text, /Análise técnica: 14 - Baixa forte \(era 20 em 19\/12; ▼ −6,0\)/);
  assert.match(d.text, /RSI 14 diário: 54,2 → 48,1 \| sinal \+0,20 → −0,10 \(piorou\)/);
  assert.match(d.text, /MVRV: 2,10 \(igual ao dia anterior\)/); assert.match(d.text, /Derivativos: indisponível/);
  assert.match(d.text, /Saiu de: Tubarões: −7\.000 BTC/); assert.match(d.text, /Foi para: Baleias: \+5\.000 BTC/);
  assert.match(d.text, /−3,0% em 24 h/);
  assert.ok(d.html.includes("MACD &lt;b&gt;") && d.html.includes("a &lt;b&gt;") && !d.html.includes("MACD <b>"));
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
