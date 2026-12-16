import test from "node:test";
import assert from "node:assert/strict";
import { alignAsOf, rollingCorr, macroPillar, SIGM } from "../src/lib/macro-calc";
import type { Obs } from "../src/lib/fred";

const START = Math.floor(Date.parse("2024-01-01T00:00:00Z") / 86400000);
const iso = (d: number) => new Date(d * 86400000).toISOString().slice(0, 10);
const mkObs = (n: number, f: (i: number) => number, step = 1): Obs[] => Array.from({ length: Math.ceil(n / step) }, (_, k) => ({ date: iso(START + k * step), v: f(k * step) }));

test("defasagem de publicação: a observação só vale depois de data + lag, e some quando velha", () => {
  const obs: Obs[] = [{ date: "2024-01-10", v: 5 }, { date: "2024-02-10", v: 6 }];
  const s = alignAsOf(obs, START, 70, 45, 120);
  assert.equal(s[0], null);                              // nada divulgado ainda
  const i1 = Math.floor(Date.parse("2024-01-10T00:00:00Z") / 86400000) + 45 - START;
  assert.equal(s[i1 - 1], null); assert.equal(s[i1], 5); // só no dia 45 depois
  const stale = alignAsOf(obs, START, 400, 0, 30);
  assert.equal(stale[399], null);                        // mais de 30 dias sem dado novo: indisponível
  assert.deepEqual(alignAsOf(undefined, START, 3, 0, 5), [null, null, null]);
});

test("correlação móvel: +1 quando andam juntos e −1 quando andam contra", () => {
  const n = 300;
  const btc = Array.from({ length: n }, (_, i) => 100 * Math.exp(0.02 * Math.sin(i / 3) + 0.001 * i) as number | null);
  const same = btc.map((x) => (x as number) * 2), inv = btc.map((x) => 1000 / (x as number));
  const c1 = rollingCorr(btc, same, 90), c2 = rollingCorr(btc, inv, 90);
  assert.ok((c1[n - 1] as number) > 0.99);
  assert.ok((c2[n - 1] as number) < -0.9);
  assert.equal(c1[5], null); // poucos pares no começo
});

test("sinais nos pontos de referência", () => {
  assert.ok(SIGM.hy(3) > 0 && SIGM.hy(7) < -0.8);
  assert.ok(SIGM.vix(12) > 0 && SIGM.vix(40) === -1);
  assert.equal(SIGM.dollar(-0.05), 1); assert.equal(SIGM.dollar(0.05), -1);
  assert.equal(SIGM.realYield(-0.5), 1);
  assert.ok(SIGM.peg(0.001) > 0 && SIGM.peg(0.02) === -1);
});

const mk = (n: number, favorable: boolean) => {
  const dates = Array.from({ length: n }, (_, i) => iso(START + i));
  const price = Array.from({ length: n }, (_, i) => 30000 + 10 * i + 800 * Math.sin(i / 4) as number | null);
  const sign = favorable ? 1 : -1;
  const fred: Record<string, Obs[]> = {
    NETLIQ: mkObs(n, (i) => 6e6 + sign * 2000 * i * (1 + (i % 5 === 0 ? 0.2 : 0)), 7),
    M2SL: mkObs(n, (i) => 20000 * (1 + sign * 0.0004 * i), 30),
    DTWEXBGS: mkObs(n, (i) => 120 - sign * 0.02 * i),
    DFII10: mkObs(n, (i) => 1.5 - sign * 0.004 * i),
    BAMLH0A0HYM2: mkObs(n, () => (favorable ? 3 : 7)),
    VIXCLS: mkObs(n, () => (favorable ? 13 : 38)),
    NASDAQCOM: mkObs(n, (i) => 15000 * (1 + sign * 0.001 * i + 0.01 * Math.sin(i / 4))),
  };
  return { start: START, n, dates, price, fred, peg: { maxDev: favorable ? 0.001 : 0.012, coin: "XYZ" } };
};
test("pilar macro: cenário favorável × cenário de estresse, com tabela de correlações", () => {
  const good = macroPillar(mk(500, true)), bad = macroPillar(mk(500, false));
  assert.equal(good.pillar.available, true);
  assert.ok((good.pillar.score as number) > 60, `favorável: ${good.pillar.score}`);
  assert.ok((bad.pillar.score as number) < 40, `estresse: ${bad.pillar.score}`);
  assert.ok(good.corr.length === 9 && good.corr.find((r) => r.label === "Ouro")?.c90 === null && good.corr.some((r) => r.c90 !== null));
  assert.equal(good.corr.find((r) => r.label === "S&P 500")?.c90, null); // série não informada: indisponível, nunca zero
  assert.ok(good.pillar.history.score.filter((x) => x !== null).length > 50); // tem histórico, não só o último dia
});
test("sem nenhuma série, o pilar fica indisponível", () => {
  const r = macroPillar({ ...mk(100, true), fred: {}, peg: null });
  assert.equal(r.pillar.available, false); assert.equal(r.pillar.score, null);
});

import { lagScan, sessionStats } from "../src/lib/macro-calc";
test("teste de defasagem acha o atraso embutido nos dados (90 dias) e marca como consistente", () => {
  const n = 3200;
  const liq = Array.from({ length: n }, (_, i) => 1000 * Math.exp(0.3 * Math.sin((2 * Math.PI * i) / 400) + 0.0002 * i) as number | null);
  const price = Array.from({ length: n }, (_, i) => (i >= 90 ? 100 * Math.exp(2 * Math.log(liq[i - 90] as number / 1000)) : null));
  const rows = lagScan(liq, price);
  const r90 = rows.find((r) => r.lag === 90)!;
  assert.ok((r90.all as number) > 0.9, JSON.stringify(r90)); assert.equal(r90.verdict, "consistente");
  assert.ok(rows.find((r) => r.lag === 0)!.all !== r90.all);
  assert.deepEqual(lagScan(Array(100).fill(null), Array(100).fill(null)).map((r) => r.verdict), Array(7).fill("indisponível"));
});
test("sessões: retorno por sessão, parte do volume e fim de semana × dia útil", () => {
  const t0 = Date.UTC(2026, 10, 2) / 1000; // segunda-feira
  const candles: number[][] = [];
  for (let h = 0; h < 24 * 28; h++) {
    const t = t0 + h * 3600, hr = h % 24, dow = new Date(t * 1000).getUTCDay();
    const o = 100000, c = o * (hr < 8 ? 1.001 : hr >= 14 && hr < 21 ? 0.9995 : 1); // Ásia sobe, EUA cai
    candles.push([t, o, o, o, c, o, dow === 0 || dow === 6 ? 5 : 10, 1]);
  }
  const s = sessionStats(candles)!;
  const get = (l: string) => s.sessions.find((x) => x.label === l)!;
  assert.ok((get("Ásia").retPct as number) > 0.05); assert.ok((get("EUA").retPct as number) < 0);
  assert.ok(Math.abs(s.sessions.reduce((a, x) => a + (x.volPct as number), 0) - 100) < 1e-6);
  assert.ok(Math.abs((s.weekendVolRatio as number) - 0.5) < 1e-9);
  assert.equal(sessionStats(candles.slice(0, 50)), null);
});
