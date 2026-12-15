"use client";

import { useMemo, useState } from "react";
import type { ChartPoint } from "@/lib/ecci";

const W = 800, H = 440, L = 56, R = 52, TOP = 12, PH = 270, BT = 300, BH = 90;
const PERIODS: [string, string, number][] = [["3m", "3 meses", 63], ["6m", "6 meses", 126], ["1a", "1 ano", 252], ["tudo", "Tudo", 100000]];
const SERIES = [
  { id: "price", label: "Preço do Bitcoin", color: "#d4af37" },
  { id: "cost", label: "ETF Realized Price Proxy (parcial)", color: "#fb923c" },
  { id: "cum", label: "Fluxo acumulado", color: "#60a5fa" },
  { id: "bars", label: "Fluxo diário", color: "#34d399" },
] as const;

const usd = (v: number) => `US$ ${v.toLocaleString("pt-BR", { maximumFractionDigits: 0 })}`;
const mi = (v: number) => `${v < 0 ? "−" : ""}US$ ${Math.abs(v).toLocaleString("pt-BR", { maximumFractionDigits: 0 })} mi`;
const br = (d: string) => d.split("-").reverse().join("/");

export function EcciChart({ points }: { points: ChartPoint[] }) {
  const [period, setPeriod] = useState("1a");
  const [log, setLog] = useState(true);
  const [on, setOn] = useState<Record<string, boolean>>({ price: true, cost: true, cum: true, bars: true });
  const [hover, setHover] = useState<number | null>(null);

  const pts = useMemo(() => points.slice(-(PERIODS.find((p) => p[0] === period)?.[2] ?? 252)), [points, period]);
  const n = pts.length;
  const x = (i: number) => L + (n < 2 ? 0 : (i / (n - 1)) * (W - L - R));

  const geo = useMemo(() => {
    const pv = pts.flatMap((p) => [on.price ? p.price : null, on.cost ? p.cost : null]).filter((v): v is number => v !== null && v > 0);
    const pMin = pv.length ? Math.min(...pv) * 0.95 : 1, pMax = pv.length ? Math.max(...pv) * 1.05 : 2;
    const f = log ? (v: number) => Math.log(v) : (v: number) => v;
    const py = (v: number) => TOP + (1 - (f(v) - f(pMin)) / (f(pMax) - f(pMin) || 1)) * PH;
    const cv = pts.map((p) => p.cum);
    const cMin = Math.min(...cv), cMax = Math.max(...cv);
    const cy = (v: number) => TOP + (1 - (v - cMin) / (cMax - cMin || 1)) * PH;
    const bMax = Math.max(...pts.map((p) => Math.abs(p.net)), 1);
    const by = (v: number) => BT + BH / 2 - (v / bMax) * (BH / 2 - 2);
    return { pMin, pMax, py, cMin, cMax, cy, bMax, by };
  }, [pts, log, on.price, on.cost]);

  const path = (get: (p: ChartPoint) => number | null, y: (v: number) => number) => {
    let d = "", pen = false;
    pts.forEach((p, i) => { const v = get(p); if (v === null || !(v > 0)) { pen = false; return; } d += `${pen ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`; pen = true; });
    return d;
  };
  const cumPath = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${geo.cy(p.cum).toFixed(1)}`).join("");

  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
    const v = log ? Math.exp(Math.log(geo.pMin) + t * (Math.log(geo.pMax) - Math.log(geo.pMin))) : geo.pMin + t * (geo.pMax - geo.pMin);
    return { y: geo.py(v), v };
  });
  const xt = [0, 0.25, 0.5, 0.75, 1].map((t) => Math.min(n - 1, Math.round(t * (n - 1))));
  const h = hover !== null ? pts[hover] : null;

  function move(e: React.PointerEvent<SVGSVGElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    setHover(Math.max(0, Math.min(n - 1, Math.round(((px - L) / (W - L - R)) * (n - 1)))));
  }
  function csv() {
    const rows = ["data;preco_usd;fluxo_usd_mi;fluxo_acumulado_usd_mi;etf_realized_price_proxy_usd", ...pts.map((p) => [p.d, p.price ?? "", p.net, p.cum, p.cost?.toFixed(0) ?? ""].join(";"))];
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["﻿" + rows.join("\n")], { type: "text/csv;charset=utf-8" }));
    a.download = `ecci-fluxos-${period}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        {PERIODS.map(([k, l]) => <button key={k} className={`btn ${period === k ? "btn-gold" : "btn-ghost"} !px-3 !py-1`} onClick={() => setPeriod(k)}>{l}</button>)}
        <span className="mx-1 text-line">|</span>
        <button className={`btn ${log ? "btn-gold" : "btn-ghost"} !px-3 !py-1`} onClick={() => setLog(true)}>Preço log</button>
        <button className={`btn ${!log ? "btn-gold" : "btn-ghost"} !px-3 !py-1`} onClick={() => setLog(false)}>Preço linear</button>
        <button className="btn btn-ghost !px-3 !py-1" onClick={csv}>Exportar CSV</button>
      </div>
      <div className="mb-2 flex flex-wrap gap-3 text-xs">
        {SERIES.map((s) => (
          <label key={s.id} className="flex cursor-pointer items-center gap-1.5">
            <input type="checkbox" checked={on[s.id]} onChange={(e) => setOn({ ...on, [s.id]: e.target.checked })} />
            <span className="inline-block h-2 w-2 rounded-full" style={{ background: s.color }} />{s.label}
          </label>
        ))}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full touch-pan-y rounded-lg bg-black/40" role="img" aria-label="Preço do Bitcoin, fluxo acumulado e fluxo diário dos ETFs" onPointerMove={move} onPointerLeave={() => setHover(null)}>
        {ticks.map((t, i) => <g key={i}><line x1={L} x2={W - R} y1={t.y} y2={t.y} stroke="#1f2b4d" /><text x={L - 6} y={t.y + 3} textAnchor="end" fontSize="10" fill="#9fb0d8">{t.v >= 1000 ? `${(t.v / 1000).toFixed(0)}k` : t.v.toFixed(0)}</text></g>)}
        {on.cum && <><text x={W - R + 6} y={TOP + 8} fontSize="10" fill="#60a5fa">{(geo.cMax / 1000).toFixed(1)} bi</text><text x={W - R + 6} y={TOP + PH} fontSize="10" fill="#60a5fa">{(geo.cMin / 1000).toFixed(1)} bi</text></>}
        {on.cum && <path d={cumPath} fill="none" stroke="#60a5fa" strokeWidth="1.6" />}
        {on.cost && <path d={path((p) => p.cost, geo.py)} fill="none" stroke="#fb923c" strokeWidth="1.6" strokeDasharray="4 3" />}
        {on.price && <path d={path((p) => p.price, geo.py)} fill="none" stroke="#d4af37" strokeWidth="1.8" />}
        {on.bars && <>
          <line x1={L} x2={W - R} y1={BT + BH / 2} y2={BT + BH / 2} stroke="#24335f" />
          {pts.map((p, i) => { const y = geo.by(p.net), z = BT + BH / 2; const bw = Math.max(1, ((W - L - R) / Math.max(n, 1)) * 0.7); return <rect key={i} x={x(i) - bw / 2} width={bw} y={Math.min(y, z)} height={Math.max(0.6, Math.abs(y - z))} fill={p.net >= 0 ? "#34d399" : "#f87171"} />; })}
          <text x={L - 6} y={BT + 8} textAnchor="end" fontSize="10" fill="#9fb0d8">+{Math.round(geo.bMax)}</text>
          <text x={L - 6} y={BT + BH} textAnchor="end" fontSize="10" fill="#9fb0d8">−{Math.round(geo.bMax)}</text>
        </>}
        {xt.map((i, k) => pts[i] && <text key={k} x={x(i)} y={H - 8} textAnchor={k === 0 ? "start" : k === xt.length - 1 ? "end" : "middle"} fontSize="10" fill="#9fb0d8">{br(pts[i].d)}</text>)}
        {h && hover !== null && (
          <g pointerEvents="none">
            <line x1={x(hover)} x2={x(hover)} y1={TOP} y2={BT + BH} stroke="#e5e7eb" strokeOpacity="0.5" strokeDasharray="3 3" />
            <g transform={`translate(${x(hover) > W / 2 ? L + 8 : W - R - 214},${TOP + 6})`}>
              <rect width="206" height="78" rx="6" fill="#0b1226" stroke="#2f4175" />
              <text x="8" y="15" fontSize="11" fill="#e5e7eb" fontWeight="600">{br(h.d)}</text>
              <text x="8" y="31" fontSize="10.5" fill="#d4af37">Preço: {h.price ? usd(h.price) : "indisponível"}</text>
              <text x="8" y="45" fontSize="10.5" fill={h.net >= 0 ? "#34d399" : "#f87171"}>Fluxo: {mi(h.net)}</text>
              <text x="8" y="59" fontSize="10.5" fill="#60a5fa">Acumulado: {mi(h.cum)}</text>
              <text x="8" y="73" fontSize="10.5" fill="#fb923c">Proxy: {h.cost ? usd(h.cost) : "indisponível"}</text>
            </g>
          </g>
        )}
      </svg>
      <p className="mt-1 text-xs text-muted">Passe o dedo ou o mouse sobre o gráfico para ver os valores de cada pregão. Eixo esquerdo: preço (e proxy); eixo direito: fluxo acumulado em US$ bilhões; barras: fluxo diário líquido (US$ milhões).</p>
    </div>
  );
}
