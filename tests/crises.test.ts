import { test } from "node:test";
import assert from "node:assert/strict";
import { parseBcb, parseMultpl, hpTrendLast, creditGap, pctObs, crisesPillar, crisesExtra, riskLabel, SIGC } from "../src/lib/crises-calc";
import { PILLAR_WEIGHTS } from "../src/lib/tendencia";
import type { Obs } from "../src/lib/fred";

const DAY = 86400000;
const iso = (d: number) => new Date(d * DAY).toISOString().slice(0, 10);
/** n observações a partir de `from` (aaaa-mm-dd), uma a cada `step` dias, com valor f(i). */
const mkObs = (from: string, n: number, step: number, f: (i: number) => number): Obs[] => { const d0 = Math.floor(Date.parse(`${from}T00:00:00Z`) / DAY); return Array.from({ length: n }, (_, i) => ({ date: iso(d0 + Math.round(i * step)), v: f(i) })); };

test("leitores: Banco Central e tabela do CAPE", () => {
  const b = parseBcb([{ data: "01/03/2025", valor: "26.50" }, { data: "01/02/2025", valor: "26.1" }, { data: "x", valor: "1" }, { data: "01/04/2025", valor: "" }, { data: "01/05/2025", valor: "27" }, { data: "01/06/2025", valor: "27.2" }, { data: "01/07/2025", valor: "27.4" }]);
  assert.deepEqual(b.map((o) => o.date), ["2025-02-01", "2025-03-01", "2025-05-01", "2025-06-01", "2025-07-01"]); assert.equal(b[1].v, 26.5);
  assert.throws(() => parseBcb({ erro: 1 })); assert.throws(() => parseBcb([{ data: "01/01/2025", valor: "1" }]));
  const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  let rows = `<tr><td>Date</td><td>Value</td></tr><tr><td>Jul 31, 2026</td><td>40.91</td></tr>`;
  for (let k = 0; k < 120; k++) { const y = 2026 - Math.floor((k + 6) / 12), m = (6 - (k % 12) + 12) % 12; rows += `<tr><td class="left">${mon[m]} 1, ${y}</td><td class="right">&#x2002;${(20 + k / 10).toFixed(2)}</td></tr>`; }
  const c = parseMultpl(`<table>${rows}</table>`);
  assert.equal(c[c.length - 1].date, "2026-07-31"); assert.equal(c[c.length - 1].v, 40.91);         // a linha ao vivo prevalece sobre a média do mês
  assert.ok(c.some((o) => o.date === "2026-06-30"));                                               // média do mês só vale no fim do mês (sem olhar o futuro)
  assert.ok(!c.some((o) => o.date.endsWith("-01")));
  assert.throws(() => parseMultpl("<table><tr><td>Jul 1, 2026</td><td>40</td></tr></table>"));
});

/** Solução densa de (I + λD'D)τ = y, para conferir o solver de banda. */
function hpDense(y: number[], lam: number): number {
  const n = y.length, A = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))), b = [...y];
  for (let r = 0; r < n - 2; r++) { const idx = [r, r + 1, r + 2], c = [1, -2, 1]; for (let a = 0; a < 3; a++) for (let q = 0; q < 3; q++) A[idx[a]][idx[q]] += lam * c[a] * c[q]; }
  for (let i = 0; i < n; i++) { for (let k = i + 1; k < n; k++) { const f = A[k][i] / A[i][i]; for (let j = i; j < n; j++) A[k][j] -= f * A[i][j]; b[k] -= f * b[i]; } }
  const t = new Array<number>(n).fill(0); for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let j = i + 1; j < n; j++) s -= A[i][j] * t[j]; t[i] = s / A[i][i]; }
  return t[n - 1];
}
test("filtro HP unilateral: reta tem hiato zero e o solver de banda bate com a solução densa", () => {
  const lin = Array.from({ length: 60 }, (_, i) => 50 + 0.7 * i);
  assert.ok(Math.abs(hpTrendLast(lin, 400000) - lin[59]) < 1e-6);
  assert.ok(Math.abs(hpTrendLast(new Array(30).fill(12), 400000) - 12) < 1e-9);
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const n of [3, 4, 9, 25]) for (const lam of [10, 1600, 400000]) { const y = Array.from({ length: n }, () => 80 + 30 * rnd()); assert.ok(Math.abs(hpTrendLast(y, lam) - hpDense(y, lam)) < 1e-6 * Math.max(1, Math.abs(y[n - 1])), `n=${n} λ=${lam}`); }
});

test("hiato de crédito: boom de crédito vira hiato positivo; só usa dados até cada data", () => {
  const base = mkObs("1990-01-01", 100, 91.3, (i) => 100 + 0.2 * i);                  // tendência suave
  const boom = base.map((o, i) => ({ ...o, v: o.v + (i >= 80 ? (i - 79) * 2.5 : 0) })); // crédito dispara nos últimos 20 trimestres
  const calm = creditGap(base), hot = creditGap(boom);
  assert.ok(Math.abs(calm[calm.length - 1].v) < 0.5);
  assert.ok(hot[hot.length - 1].v > 10);                                                // acima do limiar de alerta do BIS
  assert.equal(hot.length, 100 - 40 + 1); assert.equal(hot[0].date, boom[39].date);
  const cut = creditGap(boom.slice(0, 90));                                             // sem look-ahead: os dados futuros não mudam o hiato passado
  for (let i = 0; i < cut.length; i++) assert.ok(Math.abs(cut[i].v - hot[i].v) < 1e-9);
});

test("percentil por observação: só olha para trás e exige histórico mínimo", () => {
  const o = mkObs("2000-01-01", 10, 30, (i) => i + 1);
  const p = pctObs(o, 3);
  assert.equal(p.length, 7); assert.equal(p[0].date, o[3].date); assert.equal(p[p.length - 1].v, 1); // maior valor = percentil 1
  assert.equal(pctObs(mkObs("2000-01-01", 5, 30, () => 5), 2)[0].v, 0.5);
  const mid = pctObs([...mkObs("2000-01-01", 5, 30, (i) => i * 2), { date: "2001-01-01", v: 4 }], 3); assert.equal(mid[mid.length - 1].v, 0.5);
});

test("regras de sinal: faixas conhecidas", () => {
  assert.ok(SIGC.cape(38) < -0.8 && SIGC.cape(12) === 1 && SIGC.cape(17) === 0.5);
  assert.ok(SIGC.gap(0) > 0 && SIGC.gap(12) < -0.8 && SIGC.gap(2) === 0);
  assert.ok(SIGC.house(1) > 0 && SIGC.house(15) < -0.8 && SIGC.house(-7) < -0.4);        // boom e queda forte são fragilidade; normal não
  assert.ok(SIGC.curve(-0.5) < 0 && SIGC.curve(2) > 0.4 && SIGC.sahm(0.6) < -0.7 && SIGC.nfci(0.3) < 0 && SIGC.emOas(7) < -0.8);
  assert.equal(SIGC.brl(0.3), -1); assert.equal(SIGC.brl(-0.3), 1);
  assert.equal(riskLabel(null), null); assert.equal(riskLabel(15), "fragilidade muito alta"); assert.equal(riskLabel(85), "fragilidade muito baixa");
});

/** Mundo sintético: `stress` liga todos os sinais de fragilidade. Grade diária de 2012-01-01 a 2020-12-31. */
function world(stress: boolean): Record<string, Obs[]> {
  const q = (from: string, f: (i: number) => number) => mkObs(from, 130, 91.3, f);       // trimestral desde 1990
  const mth = (from: string, n: number, f: (i: number) => number) => mkObs(from, n, 30.4, f);
  const credit = (hot: boolean) => q("1990-01-01", (i) => 100 + 0.2 * i + (hot && i >= 100 ? (i - 99) * 2.5 : 0));
  const house = (x: number) => q("1990-01-01", () => x);
  return {
    CAPE: mth("2005-01-01", 200, () => (stress ? 38 : 16)),
    NCBEILQ027S: q("1990-01-01", (i) => (stress ? 1000 + 40 * i * i : 4000 - 5 * i)), GDP: q("1990-01-01", () => 10000),
    QUSPAM770A: credit(stress), QBRPAM770A: credit(stress), QCNPAM770A: credit(stress),
    DSR_BR: mth("2005-01-01", 200, (i) => (stress ? 20 + i * 0.05 : 30 - i * 0.05)), TDSP: q("1990-01-01", (i) => (stress ? 10 + i * 0.05 : 14 - i * 0.05)),
    DBGG_BR: mth("2006-12-01", 170, () => (stress ? 92 : 56)),
    QUSR368BIS: house(stress ? 15 : 2), QCNR368BIS: house(stress ? -9 : 2), QBRR368BIS: house(stress ? 14 : 1), QXMR368BIS: house(stress ? -8 : 2),
    T10Y3M: mkObs("2010-01-01", 4300, 1, () => (stress ? -0.6 : 2)), SAHMREALTIME: mth("2010-01-01", 150, () => (stress ? 0.9 : 0)),
    NFCI: mkObs("2010-01-01", 620, 7, () => (stress ? 0.8 : -0.6)), STLFSI4: mkObs("2010-01-01", 620, 7, () => (stress ? 2 : -1)),
    DEXBZUS: mkObs("2010-01-01", 4300, 1, (i) => (stress ? 3 * Math.exp(i * 0.0004) : 3)), BAMLEMCBPIOAS: mkObs("2010-01-01", 4300, 1, () => (stress ? 8 : 2.2)),
    BOGMBASE: mth("2010-01-01", 150, (i) => (stress ? 1000 * Math.exp(i * 0.03) : 3000 + i)), BASE_BR: mth("1995-01-01", 330, (i) => (stress ? 100 * Math.exp(i * 0.025) : 100 * Math.exp(i * 0.007))), M2SL: mth("2010-01-01", 150, (i) => 8000 + 20 * i),
    TRESEGBRM052N: mth("2010-01-01", 150, (i) => (stress ? 400 * Math.exp(-i * 0.004) : 300 + i)),
  };
}
const grid = () => { const start = Math.floor(Date.parse("2016-01-01T00:00:00Z") / DAY), n = 1800; return { start, n, dates: Array.from({ length: n }, (_, i) => iso(start + i)) }; };

test("pilar de crises: mundo calmo tem nota alta, mundo em estresse tem nota baixa; sem look-ahead", () => {
  const g = grid();
  const calm = crisesPillar({ ...g, s: world(false) }), hot = crisesPillar({ ...g, s: world(true) });
  assert.equal(calm.id, "crises"); assert.ok(calm.available && hot.available);
  assert.ok((calm.score as number) > 65, `calmo: ${calm.score}`); assert.ok((hot.score as number) < 25, `estresse: ${hot.score}`);
  assert.equal(calm.confidence, 100);
  const bu = hot.vars.find((x) => x.id === "base_us")!; assert.ok((bu.signal as number) < -0.9); assert.match(bu.value!, /^\+\d+,\d%$/);   // impressão de dinheiro: base +43% em 12 meses
  assert.ok((calm.vars.find((x) => x.id === "base_br")!.signal as number) > 0.2); assert.equal(hot.vars.find((x) => x.id === "m2_us")!.weight, 0);
  const cape = hot.vars.find((x) => x.id === "cape")!; assert.equal(cape.value, "38,0"); assert.ok((cape.signal as number) < -0.8);
  assert.ok(hot.vars.find((x) => x.id === "gap_cn")!.value!.endsWith("p.p."));
  assert.equal(hot.vars.find((x) => x.id === "lvl_br")!.available, true); assert.equal(hot.vars.find((x) => x.id === "lvl_br")!.weight, 0);
  const gap = hot.vars.find((x) => x.id === "gap_us")!; assert.ok(gap.num !== null && gap.num !== undefined);
  // histórico: nota só existe quando há cobertura mínima de dados
  assert.ok(hot.history.score.some((x) => x !== null));
});

test("pilar de crises: séries ausentes ficam indisponíveis (nunca viram zero) e reduzem a confiança", () => {
  const g = grid(), w = world(true);
  const part = crisesPillar({ ...g, s: Object.fromEntries(Object.entries(w).filter(([k]) => !["CAPE", "DBGG_BR", "BAMLEMCBPIOAS"].includes(k))) });
  assert.ok(part.available && (part.confidence as number) < 100 && (part.confidence as number) > 50);
  for (const id of ["cape", "dbgg_br", "em_oas"]) { const x = part.vars.find((y) => y.id === id)!; assert.equal(x.value, null); assert.equal(x.signal, null); assert.equal(x.available, false); }
  const none = crisesPillar({ ...g, s: {} }); assert.equal(none.available, false); assert.equal(none.score, null);
  // com a defasagem de 180 dias, o crédito de uma obs. nova ainda não aparece
  const fresh = crisesPillar({ ...g, s: { QUSR368BIS: mkObs(iso(g.start + g.n - 60), 1, 1, () => 15) } });
  assert.equal(fresh.vars.find((x) => x.id === "house_us")!.value, null);
});

test("painel complementar: CAPE com picos de 1929 e 1999, hiatos, imóveis e canais de contágio", () => {
  const cape: Obs[] = [{ date: "1929-09-30", v: 32.6 }, { date: "1950-01-31", v: 10 }, { date: "1999-12-31", v: 44.2 }, { date: "2026-07-31", v: 40.9 }];
  const x = crisesExtra({ ...world(true), CAPE: cape }, ["GDP"], 18);
  assert.equal(x.cape!.now, 40.9); assert.equal(x.cape!.peak1929!.v, 32.6); assert.equal(x.cape!.peak1999!.v, 44.2);
  assert.equal(x.gaps.length, 3); assert.ok(x.gaps.every((g) => g.value > 10));
  assert.equal(x.houses.find((h) => h.label === "China")!.value, -9);
  assert.match(x.shock[0].value ?? "", /real perdeu .*% em 90 dias/); assert.match(x.shock[1].value ?? "", /8,00 p\.p\./); assert.match(x.shock[3].value ?? "", /92,0% do PIB/);
  assert.equal(x.money.length, 3); assert.ok(x.money.find((m) => m.label.includes("EUA") && m.label.includes("Base"))!.value > 30);
  assert.deepEqual(x.moneyCharts.map((c) => c.id), ["base_us", "base_br"]);
  const us = x.moneyCharts[0], brz = x.moneyCharts[1];
  const r = crisesExtra({ BASE_RESTR_BR: mkObs("2000-01-01", 30, 30.4, (i) => 438e6 + i) }, [], null).moneyCharts;   // restrita: R$ mil → R$ bilhões
  assert.deepEqual(r.map((c) => c.id), ["base_br_restrita"]); assert.ok(Math.abs((r[0].points[0].brl as number) - 438) < 1e-6);
  assert.ok(us.points.every((p) => p.d >= "2000-01-01")); assert.ok(brz.points.length > 100);
  const w = world(true), b0 = w.BASE_BR.find((o) => o.date >= "2000-01-01")!;
  assert.ok(Math.abs((brz.points[0].brl as number) - b0.v / 1e6) < 1e-12);                         // R$ mil → R$ bilhões (moeda original)
  const fx = (date: string) => w.DEXBZUS.filter((o) => o.date <= date).pop()?.v ?? null;           // câmbio vigente na data
  const p15 = brz.points.find((p) => p.d >= "2012-01-01")!, f15 = fx(p15.d)!;
  assert.ok(Math.abs((p15.usd as number) - (p15.brl as number) / f15) < 1e-9);                      // R$ → US$ pelo câmbio da data
  assert.equal(brz.points[0].usd, null);                                                            // antes do câmbio existir: indisponível, nunca zero
  const mil = crisesExtra({ BOGMBASE: mkObs("2000-01-01", 30, 30.4, (i) => 5_000_000 + i) }, [], null).moneyCharts[0];       // série em milhões de dólares → bilhões
  assert.ok((mil.points[0].usd as number) > 4999 && (mil.points[0].usd as number) < 5001); assert.equal(mil.points[0].brl, null);
  assert.equal(x.risk, "fragilidade muito alta"); assert.match(x.diag[0], /GDP/);
  const empty = crisesExtra({}, [], null); assert.equal(empty.cape, null); assert.equal(empty.money.length, 0); assert.equal(empty.moneyCharts.length, 0); assert.equal(empty.shock.filter((s) => s.value !== null).length, 0); assert.equal(empty.risk, null);
});

test("pesos: o termômetro de crises entra na média da nota final", () => { assert.equal(PILLAR_WEIGHTS.crises, 0.12); });

test("pilar de crises: grade mais longa (desde 2000) dá a mesma nota nas datas em comum, então a síntese não muda", () => {
  const s = world(true), DAYN = 86400000;
  const st1 = Math.floor(Date.parse("2012-01-01T00:00:00Z") / DAYN), st2 = Math.floor(Date.parse("2016-01-01T00:00:00Z") / DAYN), n2 = 1800;
  const mk = (st: number, n: number) => crisesPillar({ start: st, n, dates: Array.from({ length: n }, (_, i) => iso(st + i)), s });
  const long = mk(st1, st2 - st1 + n2), short = mk(st2, n2);
  const sliced = long.history.score.slice(st2 - st1);
  assert.equal(sliced.length, short.history.score.length);
  sliced.forEach((x, i) => { if (i < 120) return; /* variação de 90 dias precisa de histórico: a grade longa é a mais correta nos primeiros dias */ const y = short.history.score[i]; assert.ok((x === null && y === null) || (x !== null && y !== null && Math.abs(x - y) < 1e-9), `dia ${i}`); });
  assert.ok(long.history.score.slice(0, 400).some((x) => x !== null));   // o trecho anterior ao Bitcoin também tem nota
});
