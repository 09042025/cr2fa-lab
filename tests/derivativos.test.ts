import test from "node:test";
import assert from "node:assert/strict";
import { bsDelta, slippage, bookStats, gammaFlip, bsGamma, parseOption, parseFuture, maxPain, skew, termStructure, basis, depth, netGex, computeMetrics, interp, SIG, rollingPercentile, derivPillar, type DerivMetrics, type RawOpt, type RawFut, type Opt } from "../src/lib/derivativos-calc";

const NOW = Date.UTC(2026, 11, 16, 12);
const S = 100000;
const o = (name: string, oi: number, iv: number | null): RawOpt => ({ name, oi, iv });
const po = (r: RawOpt) => parseOption(r) as Opt;

test("gamma de Black-Scholes bate com o valor conhecido (S=K=100, σ=20%, T=1)", () => {
  assert.ok(Math.abs((bsGamma(100, 100, 0.2, 1) as number) - 0.0198475) < 1e-6);
  assert.equal(bsGamma(100, 100, 0, 1), null);
  assert.equal(bsGamma(100, 100, 0.2, 0), null);
});

test("nomes dos instrumentos: opção, futuro datado e perpétuo", () => {
  const a = parseOption(o("BTC-5DEC26-90000-P", 10, 55));
  assert.equal(a?.type, "P"); assert.equal(a?.strike, 90000); assert.equal(a?.expiry, Date.UTC(2026, 11, 5, 8));
  assert.equal(parseOption(o("ETH-5DEC26-90000-P", 10, 55)), null);
  assert.equal(parseOption(o("BTC-5XXX26-90000-P", 10, 55)), null);
  assert.equal(parseFuture({ name: "BTC-PERPETUAL", oi: 1, mark: 1, funding8h: 0 })?.expiry, null);
  assert.equal(parseFuture({ name: "BTC-26MAR27", oi: 1, mark: 1, funding8h: null })?.expiry, Date.UTC(2027, 2, 26, 8));
  assert.equal(parseFuture({ name: "BTC_USDC-PERPETUAL", oi: 1, mark: 1, funding8h: null }), null);
});

test("max pain: o strike onde as opções pagam menos", () => {
  const list = [
    o("BTC-15JAN27-80000-C", 10, 50), o("BTC-15JAN27-90000-C", 20, 50), o("BTC-15JAN27-100000-C", 30, 50), o("BTC-15JAN27-110000-C", 20, 50), o("BTC-15JAN27-120000-C", 10, 50),
    o("BTC-15JAN27-80000-P", 10, 50), o("BTC-15JAN27-90000-P", 20, 50), o("BTC-15JAN27-100000-P", 30, 50), o("BTC-15JAN27-110000-P", 20, 50), o("BTC-15JAN27-120000-P", 10, 50),
  ].map(po);
  const m = maxPain(list, NOW);
  assert.equal(m?.price, 100000); assert.equal(m?.expiry, "2027-01-15");
  assert.equal(maxPain(list.slice(0, 3), NOW), null); // poucos strikes
});

test("delta de Black-Scholes: calls entre 0 e 1, puts entre −1 e 0, e paridade", () => {
  const c = bsDelta(100, 100, 0.2, 1, "C") as number, p = bsDelta(100, 100, 0.2, 1, "P") as number;
  assert.ok(Math.abs(c - 0.5398) < 1e-3);
  assert.ok(Math.abs(c - p - 1) < 1e-9);
  assert.equal(bsDelta(100, 100, 0, 1, "C"), null);
});

test("skew de 25 delta: IV da put de delta −0,25 menos IV da call de delta +0,25 (~30 dias)", () => {
  // com IV ~55% e 30 dias, a put de 25 delta fica perto de 91 mil e a call de 25 delta perto de 112 mil
  const list = [o("BTC-15JAN27-91000-P", 5, 62), o("BTC-15JAN27-112500-C", 5, 52), o("BTC-15JAN27-100000-C", 5, 55), o("BTC-15JAN27-80000-P", 5, 70)].map(po);
  const r = skew(list, S, NOW);
  assert.ok(r && Math.abs(r.value - 10) < 1e-9, JSON.stringify(r));
  assert.equal(skew([o("BTC-15JAN27-60000-P", 5, 62), o("BTC-15JAN27-150000-C", 5, 52)].map(po), S, NOW), null); // longe demais de 25 delta
});

test("derrapagem e profundidade do livro", () => {
  const book = { mark: 100, bids: [[99.9, 5e6], [99.5, 5e6], [98, 20e6]] as [number, number][], asks: [[100.1, 5e6], [100.5, 5e6], [102, 20e6]] as [number, number][] };
  const s10 = slippage(book, 10e6, "sell") as number; // 5 mi a 99,9 e 5 mi a 99,5: média 99,7
  assert.ok(Math.abs(s10 - 0.003) < 1e-9);
  assert.ok(Math.abs((slippage(book, 5e6, "buy") as number) - 0.001) < 1e-9);
  assert.equal(slippage(book, 100e6, "sell"), null); // sem profundidade suficiente
  const st = bookStats({ ...book, bids: [[99.9, 5e6], [99.5, 5e6], [98, 20e6], [90, 1e6]], asks: [[100.1, 5e6], [100.5, 5e6], [102, 20e6], [110, 1e6]] });
  assert.equal(st.table.length, 4);
  assert.deepEqual(st.table[1], { pct: 0.01, bid: 10e6, ask: 10e6 });
  assert.ok(Math.abs((st.spreadBp as number) - 20) < 1e-6);
  assert.ok(Math.abs((st.absorb100 as number) - 100e6 / 30e6) < 1e-9);
});

test("gamma flip: acha onde o gamma líquido troca de sinal e devolve null sem cruzamento", () => {
  const mk = (t: "C" | "P", strikes: number[], oi: number) => strikes.map((k) => po(o(`BTC-15JAN27-${k}-${t}`, oi, 55)));
  // puts pesadas abaixo e calls pesadas acima: o gamma líquido muda de sinal entre as duas pilhas
  const opts = [...mk("P", [70000, 75000, 80000, 85000, 90000, 92000], 300), ...mk("C", [108000, 110000, 115000, 120000, 125000, 130000], 300)];
  const f = gammaFlip(opts, S, NOW);
  assert.ok(f !== null && f > 60000 && f < 140000, String(f));
  assert.equal(gammaFlip(mk("C", [95000, 98000, 100000, 102000, 105000, 108000, 110000, 112000, 115000, 118000], 100), S, NOW), null); // só calls: sem cruzamento
});

test("estrutura a termo: curto acima do longo = positivo", () => {
  const list = [o("BTC-25DEC26-100000-C", 5, 70), o("BTC-27MAR27-100000-C", 5, 50)].map(po);
  const r = termStructure(list, S, NOW);
  assert.ok(r && Math.abs(r.ratio - 0.4) < 1e-9);
  assert.equal(termStructure(list.slice(0, 1), S, NOW), null);
});

test("basis anualizado do futuro de ~60 dias", () => {
  const fut = parseFuture({ name: "BTC-13FEB27", oi: 1, mark: 101000, funding8h: null });
  const r = basis([fut], 100000, NOW); // 13/02 08:00 - 16/12 12:00 = ~58 dias
  assert.ok(r && r.days >= 57 && r.days <= 59);
  assert.ok(Math.abs((r as { ann: number }).ann - 0.01 * (365 / (r as { days: number }).days)) < 0.003);
  assert.equal(basis([parseFuture({ name: "BTC-25DEC26", oi: 1, mark: 100500, funding8h: null })], 100000, NOW), null); // perto demais do vencimento
});

test("profundidade só vale se o livro cobre a faixa", () => {
  const full = { mark: 100, bids: [[99.5, 10], [99, 20], [98, 5]] as [number, number][], asks: [[100.5, 10], [101, 5], [102, 50]] as [number, number][] };
  assert.deepEqual(depth(full, 0.01), { bid: 30, ask: 15 }); // ±1%: compras em 99,0 a 99,5; vendas em 100,5 a 101
  assert.equal(depth({ ...full, bids: [[99.5, 10]] }, 0.01), null);
});

test("gamma líquido: calls positivas, puts negativas", () => {
  const mk = (t: "C" | "P", n: number) => Array.from({ length: n }, (_, i) => po(o(`BTC-15JAN27-${90000 + i * 2000}-${t}`, 100, 55)));
  assert.ok((netGex([...mk("C", 10), ...mk("P", 2)], S, NOW) as number) > 0);
  assert.ok((netGex([...mk("C", 2), ...mk("P", 10)], S, NOW) as number) < 0);
  assert.equal(netGex(mk("C", 3), S, NOW), null); // amostra pequena
});

test("interpolação e sinais nos pontos de referência", () => {
  assert.equal(interp([[0, 0], [10, 1]], 5), 0.5);
  assert.equal(interp([[0, 0], [10, 1]], -3), 0);
  assert.equal(interp([[0, 0], [10, 1]], 99), 1);
  assert.ok(Math.abs(SIG.funding(0.0001)) < 1e-12);  // 0,01% = neutro
  assert.equal(SIG.funding(0.0005), -1);              // ≥ 0,05% = −1
  assert.equal(SIG.funding(-0.0003), 1);
  assert.ok(SIG.basis(0.1) > 0 && SIG.basis(-0.02) < 0 && SIG.basis(0.5) === -1);
  assert.ok(SIG.skew(12) < -0.8 && SIG.skew(-3) > 0);
  assert.equal(SIG.oiPrice(0.05, -0.05), -0.8);
  assert.equal(SIG.oiPrice(0.05, 0.05), 0.5);
  assert.equal(SIG.oiPrice(0.01, 0.01), 0);
});

test("percentil móvel não olha o futuro", () => {
  const s = Array.from({ length: 60 }, (_, i) => (i === 59 ? 1000 : i));
  const p = rollingPercentile(s);
  assert.equal(p[10], null);          // menos de 20 pontos conhecidos
  assert.ok((p[59] as number) > 99);  // 1000 é o maior de todos
  const s2 = s.slice(); s2[59] = -5;
  assert.deepEqual(rollingPercentile(s2).slice(0, 59), p.slice(0, 59)); // mudar o último não altera os anteriores
});

const fullMetrics = (over: Partial<DerivMetrics> = {}): DerivMetrics => ({ at: NOW, spot: S, funding8h: 0.0001, oiUsd: 3e9, basisAnn: 0.09, basisDays: 58, basisName: "BTC-13FEB27", bidUsd1: 60e6, askUsd1: 40e6, depthRatio: 1.5, callOi: 100, putOi: 70, pcr: 0.7, skew: 1, skewExpiry: "2027-01-15", termFront: 50, termBack: 52, term: -0.04, gexUsd: 2e8, maxPain: 100000, maxPainExpiry: "2027-01-15", gammaFlip: 92000, ...over });
const dayOf = (ms: number) => Math.floor(ms / 86400000);

test("pilar de derivativos: cenário saudável e cenário de estresse, com cobertura", () => {
  const n = 40, start = dayOf(NOW) - (n - 1);
  const dates = Array.from({ length: n }, (_, i) => new Date((start + i) * 86400000).toISOString().slice(0, 10));
  const price = Array.from({ length: n }, () => 100000 as number | null);
  const dvol = Array.from({ length: 30 }, (_, i) => [start + i, 50 + (i % 7)] as [number, number]);
  const calm = derivPillar({ start, n, dates, hist: new Map([[dayOf(NOW), fullMetrics()]]), fundingDaily: [], dvolDaily: dvol, price, liq: null, cme: null });
  assert.equal(calm.available, true);
  assert.ok((calm.score as number) > 55, `calmo: ${calm.score}`);
  const stress = derivPillar({ start, n, dates, hist: new Map([[dayOf(NOW), fullMetrics({ funding8h: 0.0006, basisAnn: 0.45, depthRatio: 0.6, pcr: 1.5, skew: 14, term: 0.4, gexUsd: -5e8 })]]), fundingDaily: [], dvolDaily: dvol, price, liq: null, cme: null });
  assert.ok((stress.score as number) < 30, `estresse: ${stress.score}`);
  // OI × preço só aparece com 7 dias de histórico guardado
  assert.equal(calm.vars.find((x) => x.id === "oi_price")?.available, false);
  assert.equal(calm.vars.find((x) => x.id === "oi_usd")?.value?.includes("bi"), true);
});

test("pilar sem dados suficientes fica indisponível, e dia depois do último ponto on-chain cai no último ponto", () => {
  const n = 10, start = dayOf(NOW) - 20, dates = Array.from({ length: n }, (_, i) => new Date((start + i) * 86400000).toISOString().slice(0, 10));
  const empty = derivPillar({ start, n, dates, hist: new Map(), fundingDaily: [], dvolDaily: [], price: new Array(n).fill(null), liq: null, cme: null });
  assert.equal(empty.available, false); assert.equal(empty.score, null);
  const late = derivPillar({ start, n, dates, hist: new Map([[dayOf(NOW), fullMetrics()]]), fundingDaily: [], dvolDaily: [], price: new Array(n).fill(null), liq: null, cme: null });
  assert.equal(late.available, true); assert.equal(late.lastDate, dates[n - 1]);
});

test("computeMetrics junta tudo e tolera partes faltando", () => {
  const futs: RawFut[] = [{ name: "BTC-PERPETUAL", oi: 2e9, mark: 100010, funding8h: 0.0001 }, { name: "BTC-13FEB27", oi: 1e9, mark: 101000, funding8h: null }];
  const opts = [o("BTC-15JAN27-90000-P", 10, 60), o("BTC-15JAN27-110000-C", 30, 50)];
  const m = computeMetrics({ futures: futs, options: opts, spot: S, book: null, nowMs: NOW });
  assert.equal(m.oiUsd, 3e9); assert.equal(m.funding8h, 0.0001); assert.ok(Math.abs((m.pcr as number) - 1 / 3) < 1e-9);
  assert.equal(m.depthRatio, null); assert.equal(m.gexUsd, null);
  const bare = computeMetrics({ futures: [], options: [], spot: null, book: null, nowMs: NOW });
  assert.equal(bare.oiUsd, null); assert.equal(bare.pcr, null); assert.equal(bare.basisAnn, null);
});

import { oiSeries, buildLiqPanel } from "../src/lib/futures";
test("painel de liquidações: soma por período e divide o interesse em aberto por proporção de contas", () => {
  const day = 86400, t0 = 1_700_000_000 - (1_700_000_000 % day);
  const daily = Array.from({ length: 400 }, (_, i) => ({ t: t0 + i * day, longUsd: 10, shortUsd: 5 }));
  const hourly = Array.from({ length: 48 }, (_, i) => ({ t: t0 + i * 3600, longUsd: 1, shortUsd: 2 }));
  const oiH = [{ symbol: "A", history: daily.map((d) => ({ t: d.t, c: 100 })) }, { symbol: "B", history: daily.map((d) => ({ t: d.t, c: 100 })) }];
  const lsH = [{ symbol: "A", history: daily.map((d) => ({ t: d.t, l: 60, s: 40 })) }];
  const oi = oiSeries(oiH, lsH);
  const last = oi[oi.length - 1];
  assert.equal(last.total, 200); assert.ok(Math.abs((last.long as number) - 120) < 1e-9); assert.ok(Math.abs(last.coverage - 0.5) < 1e-9);
  const p = buildLiqPanel(hourly, daily, oi);
  const g = (k: string) => p.periods.find((x) => x.key === k)!;
  assert.equal(g("24h").liqLong, 24); assert.equal(g("24h").liqShort, 48);
  assert.equal(g("7d").liqLong, 70); assert.equal(g("30d").liqShort, 150); assert.equal(g("1y").liqLong, 3650);
  assert.equal(g("7d").oiStart?.total, 200);
  // sem proporção de contas: não inventa a divisão
  const semLs = oiSeries(oiH, []); assert.equal(semLs[semLs.length - 1].long, null);
  assert.equal(buildLiqPanel([], [], []).periods[0].liqLong, null);
});
