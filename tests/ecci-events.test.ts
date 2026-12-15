import test from "node:test";
import assert from "node:assert/strict";
import { easter, nyseHolidays, optionsExpiries, cmeExpiries, f13Deadlines, FOMC_DECISIONS, nyToBrt } from "../src/lib/ecci-events";
import { stat, indexOnOrAfter, windowGroups, studyEvent } from "../src/lib/ecci-study";
import type { Day } from "../src/lib/ecci-calc";

test("Páscoa conhecida", () => { assert.equal(easter(2024), "2024-03-31"); assert.equal(easter(2025), "2025-04-20"); assert.equal(easter(2026), "2026-04-05"); });
test("feriados NYSE 2025 e 2026", () => {
  assert.deepEqual(nyseHolidays(2025), ["2025-01-01", "2025-01-20", "2025-02-17", "2025-04-18", "2025-05-26", "2025-06-19", "2025-07-04", "2025-09-01", "2025-11-27", "2025-12-25"]);
  assert.ok(nyseHolidays(2026).includes("2026-04-03") && nyseHolidays(2026).includes("2026-07-03"));
});
test("opções: 3ª sexta e feriado vira quinta", () => {
  const o = optionsExpiries(2025, 2025);
  assert.equal(o[0], "2025-01-17"); assert.equal(o[3], "2025-04-17"); // 18/04 é Sexta-feira Santa
  assert.equal(o[5], "2025-06-20");
});
test("CME: última sexta do mês", () => { const c = cmeExpiries(2025, 2025); assert.equal(c[0], "2025-01-31"); assert.equal(c[3], "2025-04-25"); });
test("13F: 45 dias depois do trimestre", () => { const f = f13Deadlines(2025, 2025); assert.equal(f[0], "2025-02-14"); assert.equal(f[1], "2025-05-15"); assert.equal(f[2], "2025-08-14"); assert.equal(f[3], "2025-11-14"); });
test("FOMC: 32 datas, quarta-feira (exceto 07/11/2024, quinta)", () => { assert.equal(FOMC_DECISIONS.length, 32); for (const d of FOMC_DECISIONS) assert.equal(new Date(d + "T12:00:00Z").getUTCDay(), d === "2024-11-07" ? 4 : 3, d); });
test("horário Brasília", () => { assert.equal(nyToBrt("2026-12-10", "08:30").brt, "10:30"); assert.equal(nyToBrt("2026-07-15", "08:30").brt, "09:30"); });
test("stat e amostra", () => { const s = stat([1, -1, 3]); assert.equal(s.n, 3); assert.equal(s.pos?.toFixed(1), "66.7"); assert.equal(stat([]).mean, null); });

function mk(n: number): Day[] {
  const out: Day[] = []; let t = Date.UTC(2024, 0, 11);
  while (out.length < n) { const d = new Date(t); t += 86400000; if ([0, 6].includes(d.getUTCDay())) continue; out.push({ date: d.toISOString().slice(0, 10), net: 100, byFund: [], price: 50000 + out.length, ret: null, btcEq: null, issuance: 0 }); }
  return out;
}
test("estudo de eventos: sem look-ahead e janelas", () => {
  const days = mk(600);
  assert.equal(indexOnOrAfter(days, "2099-01-01"), null);
  const r = studyEvent("opex", days)!;
  assert.ok(r.n > 10 && !r.insufficient); assert.equal(r.pre.mean, 100); assert.ok((r.ret.mean ?? 0) > 0);
  const last = days[days.length - 1].date; assert.ok(r.rows.every((x) => x.date < last));
  assert.ok(windowGroups("mstart", days, 5).every(([a, b]) => b - a <= 4));
});
