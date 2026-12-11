"use client";

import { useEffect, useState } from "react";
import { aaveSim, hfLevel } from "@/lib/aave-sim";

const usd = (v: number) => `US$ ${v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const TONE = { up: "text-up", warn: "text-yellow-300", down: "text-down" } as const;
const BAR = { up: "bg-up", warn: "bg-yellow-300", down: "bg-down" } as const;

function Slider({ label, value, min, max, step, onChange, shown, marks }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; shown: string; marks?: string[] }) {
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between"><label className="text-sm font-semibold">{label}</label><span className="text-sm font-semibold">{shown}</span></div>
      <input type="range" className="w-full accent-[#d4a72c]" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      {marks && <div className="flex justify-between text-[11px] text-muted">{marks.map((m) => <span key={m}>{m}</span>)}</div>}
    </div>
  );
}

export function AaveSimulator() {
  const [priceText, setPriceText] = useState("");
  const [hf, setHf] = useState(2.5);
  const [amort, setAmort] = useState(0);
  const [collat, setCollat] = useState(0);
  const [future, setFuture] = useState(30000);
  const [live, setLive] = useState<string | null>(null);

  useEffect(() => {
    let dead = false;
    fetch("/api/onchain/spot", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { usd: number } | null) => { if (!dead && d?.usd) { setPriceText(String(Math.round(d.usd * 100) / 100).replace(".", ",")); setLive("preço ao vivo"); } })
      .catch(() => {});
    return () => { dead = true; };
  }, []);

  const price = Number(priceText.includes(",") ? priceText.replace(/\./g, "").replace(",", ".") : priceText);
  const r = aaveSim({ price, hf, amortPct: amort, collatPct: collat, futurePrice: future });
  const lvl = r ? hfLevel(r.hfFuture) : null;
  const reset = () => { setHf(2.5); setAmort(0); setCollat(0); };

  return (
    <div className="card space-y-5 p-4 md:p-6">
      <div>
        <label className="text-xs text-muted">Preço atual do BTC em dólares{live ? ` (${live}; pode editar)` : ""}</label>
        <input className="input mt-1 w-full" inputMode="decimal" value={priceText} onChange={(e) => setPriceText(e.target.value)} placeholder="Ex.: 90000" />
      </div>
      <Slider label="Health Factor inicial" value={hf} min={1.05} max={5} step={0.01} onChange={setHf} shown={hf.toFixed(2)} marks={["1,05", "2", "3", "5"]} />
      <Slider label="Amortização da dívida" value={amort} min={0} max={90} step={1} onChange={setAmort} shown={`${amort}%`} />
      <Slider label="Aumento da garantia em BTC" value={collat} min={0} max={200} step={1} onChange={setCollat} shown={`${collat}%`} />

      {!r ? <p className="text-sm text-down">Digite um preço válido do BTC.</p> : (
        <>
          <div className="grid grid-cols-2 gap-4 border-t border-line pt-4">
            <div><p className="text-xs text-muted">Novo Health Factor</p><p className={`text-2xl font-bold ${TONE[hfLevel(r.hfNew).tone]}`}>{r.hfNew.toFixed(2)}</p></div>
            <div><p className="text-xs text-muted">Preço de liquidação</p><p className="text-2xl font-bold text-down">{usd(r.liqPrice)}</p></div>
            <div><p className="text-xs text-muted">Queda suportada</p><p className="text-xl font-semibold">{(r.dropSupported * 100).toFixed(2)}%</p></div>
            <div><p className="text-xs text-muted">Redução do preço de liquidação</p><p className="text-xl font-semibold">{usd(r.liqReduction)}</p></div>
          </div>

          <div className="border-t border-line pt-4">
            <Slider label="Simular preço futuro do BTC" value={future} min={10000} max={100000} step={500} onChange={setFuture} shown={usd(future)} marks={["10k", "30k", "50k", "100k"]} />
            <div className="mt-3 rounded-lg bg-panel-2 p-3">
              <p className="text-xs text-muted">Health Factor no cenário simulado</p>
              <p className={`text-2xl font-bold ${TONE[lvl!.tone]}`}>{r.hfFuture.toFixed(3)}</p>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-black/40"><div className={`h-full ${BAR[lvl!.tone]}`} style={{ width: `${Math.min(100, Math.max(2, (r.hfFuture / 3) * 100))}%` }} /></div>
              <p className={`mt-1.5 text-sm ${TONE[lvl!.tone]}`}>{lvl!.label}</p>
            </div>
          </div>
        </>
      )}
      <button onClick={reset} className="btn w-full">Restaurar posição original</button>
      <p className="text-xs text-muted">Simulação educativa: considera garantia 100% em BTC e dívida em stablecoin, com o Health Factor proporcional ao preço do BTC. Na Aave real, o limiar de liquidação, os juros acumulados e a mistura de garantias mudam o resultado. Confira sempre o painel da Aave antes de decidir. Não é recomendação de investimento.</p>
    </div>
  );
}
