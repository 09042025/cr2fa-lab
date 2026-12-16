"use client";
import { useState } from "react";
import type { LiqPanel as Data, PeriodKey } from "@/lib/futures";
import { usdCompact } from "@/lib/format";

const na = "indisponível";
const pct = (a: number | null, b: number | null) => (a === null || b === null || a + b <= 0 ? na : `${((a / (a + b)) * 100).toFixed(0)}% / ${((b / (a + b)) * 100).toFixed(0)}%`);
const delta = (now: number | null, then: number | null | undefined) => (now === null || then === null || then === undefined || then <= 0 ? null : (now / then - 1) * 100);
const dTxt = (d: number | null) => (d === null ? na : `${d >= 0 ? "+" : "−"}${Math.abs(d).toFixed(1)}%`);

export default function LiqPanel({ data, off }: { data: Data | null; off: boolean }) {
  const [k, setK] = useState<PeriodKey>("24h");
  if (off) return <p className="mb-3 text-xs text-muted">Liquidações e posições abertas: falta cadastrar a chave gratuita da Coinalyze (página Futuros).</p>;
  if (!data) return <p className="mb-3 text-xs text-muted">Liquidações e posições abertas: indisponíveis agora (a Coinalyze não respondeu).</p>;
  const p = data.periods.find((x) => x.key === k) ?? data.periods[0];
  const oi = data.oiNow;
  const liqTot = p.liqLong !== null && p.liqShort !== null ? p.liqLong + p.liqShort : null;
  const cell = "rounded-lg border border-line bg-panel-2 p-3";
  const short = p.days > 1 && p.liqDays > 0 && p.liqDays < p.days * 0.9;
  return (
    <div className="mb-4">
      <h3 className="mb-2 text-sm font-semibold text-white">Liquidações e posições abertas (Bitcoin, principais corretoras somadas)</h3>
      <div className="mb-2 flex flex-wrap gap-2">
        {data.periods.map((x) => <button key={x.key} type="button" onClick={() => setK(x.key)} className={`btn ${x.key === k ? "btn-gold" : "btn-ghost"}`}>{x.label}</button>)}
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <div className={cell}>
          <p className="text-xs text-muted">Liquidados em {p.label}</p>
          <p className="mt-1 flex justify-between text-sm"><span>Longs (compradores)</span><span className="font-semibold text-down">{usdCompact(p.liqLong)}</span></p>
          <p className="mt-1 flex justify-between text-sm"><span>Shorts (vendedores)</span><span className="font-semibold text-up">{usdCompact(p.liqShort)}</span></p>
          <p className="mt-1 flex justify-between text-xs text-muted"><span>Total · longs / shorts</span><span>{liqTot === null ? na : usdCompact(liqTot)} · {pct(p.liqLong, p.liqShort)}</span></p>
        </div>
        <div className={cell}>
          <p className="text-xs text-muted">Em aberto agora (estimativa)</p>
          <p className="mt-1 flex justify-between text-sm"><span>Longs (compradores)</span><span className="font-semibold">{oi ? usdCompact(oi.long) : na}</span></p>
          <p className="mt-1 flex justify-between text-sm"><span>Shorts (vendedores)</span><span className="font-semibold">{oi ? usdCompact(oi.short) : na}</span></p>
          <p className="mt-1 flex justify-between text-xs text-muted"><span>Total · longs / shorts</span><span>{oi ? `${usdCompact(oi.total)} · ${pct(oi.long, oi.short)}` : na}</span></p>
          {p.key !== "24h" || p.oiStart ? (
            <p className="mt-1 flex justify-between text-xs text-muted"><span>Há {p.label}: longs {usdCompact(p.oiStart?.long ?? null)}, shorts {usdCompact(p.oiStart?.short ?? null)}</span><span>longs {dTxt(delta(oi?.long ?? null, p.oiStart?.long))} · shorts {dTxt(delta(oi?.short ?? null, p.oiStart?.short))}</span></p>
          ) : null}
        </div>
      </div>
      <p className="mt-1 text-xs text-muted">
        Liquidado = posições fechadas à força no período (fonte: Coinalyze). Em aberto = interesse em aberto dos perpétuos (US$), dividido entre compradores e vendedores pela proporção de CONTAS compradas e vendidas
        {oi ? ` (informada para ${(oi.coverage * 100).toFixed(0)}% do interesse em aberto)` : ""}: é uma estimativa, não o valor nocional exato de cada lado.
        {short ? ` Só há ${p.liqDays} dias de dados para este período.` : ""} O dia corrente entra incompleto. {data.notes.join(" ")}
      </p>
    </div>
  );
}
