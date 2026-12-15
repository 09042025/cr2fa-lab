"use client";
import { useMemo, useState } from "react";

export interface TLine { id: string; label: string; color: string; values: (number | null)[]; width?: number }
const BANDS: [number, number, string][] = [[0, 20, "rgba(239,68,68,0.10)"], [20, 40, "rgba(245,158,11,0.07)"], [40, 60, "rgba(148,163,184,0.05)"], [60, 80, "rgba(132,204,22,0.07)"], [80, 100, "rgba(34,197,94,0.10)"]];
const br = (iso: string) => iso.split("-").reverse().join("/");
const PERIODS: [string, number][] = [["6 meses", 183], ["1 ano", 365], ["3 anos", 1095], ["Tudo", 0]];

/** Gráfico de notas de 0 a 100 (50 = neutro) com faixas de leitura e o preço do Bitcoin (escala log, tracejado) ao fundo. */
/** Média móvel exponencial (janela em pontos) que ignora lacunas; só para leitura visual, os números do painel continuam brutos. */
function ema(v: (number | null)[], win: number): (number | null)[] {
  const a = 2 / (win + 1);
  let prev: number | null = null;
  return v.map((x) => { if (x === null || x === undefined) return null; prev = prev === null ? x : prev + a * (x - prev); return prev; });
}

export function TrendChart({ dates, lines: rawLines, price, defaultDays = 365, smoothWin = 5, thin = false }: { dates: string[]; lines: TLine[]; price?: (number | null)[]; defaultDays?: number; smoothWin?: number; thin?: boolean }) {
  const [days, setDays] = useState(defaultDays);
  const [smooth, setSmooth] = useState(true);
  const lines = useMemo(() => (smooth && smoothWin > 1 ? rawLines.map((l) => ({ ...l, values: ema(l.values, smoothWin) })) : rawLines), [rawLines, smooth, smoothWin]);
  const [hover, setHover] = useState<number | null>(null);
  const [off, setOff] = useState<Record<string, boolean>>({});
  const W = 640, H = 260, L = 30, R = 8, T = 10, B = 22;
  const i0 = useMemo(() => {
    if (!days || !dates.length) return 0;
    const lim = new Date(Date.parse(`${dates[dates.length - 1]}T00:00:00Z`) - days * 86400000).toISOString().slice(0, 10);
    const k = dates.findIndex((d) => d >= lim); return k < 0 ? 0 : k;
  }, [days, dates]);
  const n = dates.length - i0;
  if (n < 2) return <p className="text-sm text-muted">Histórico insuficiente para o gráfico.</p>;
  const x = (i: number) => L + ((i - i0) / (dates.length - 1 - i0)) * (W - L - R);
  const y = (v: number) => T + (1 - v / 100) * (H - T - B);
  const pr = price ?? [];
  const pv = pr.slice(i0).filter((v): v is number => v !== null && v > 0);
  const pmin = Math.min(...pv), pmax = Math.max(...pv);
  const py = (v: number) => T + (1 - (Math.log(v) - Math.log(pmin)) / Math.max(1e-9, Math.log(pmax) - Math.log(pmin))) * (H - T - B);
  const path = (vals: (number | null)[], f: (v: number) => number) => { let d = "", pen = false; for (let i = i0; i < dates.length; i++) { const v = vals[i]; if (v === null || v === undefined) { pen = false; continue; } d += `${pen ? "L" : "M"}${x(i).toFixed(1)} ${f(v).toFixed(1)}`; pen = true; } return d; };
  const ticks = [0, 20, 40, 50, 60, 80, 100];
  const xt = [0, 0.25, 0.5, 0.75, 1].map((f) => i0 + Math.round(f * (dates.length - 1 - i0)));
  const onMove = (e: React.PointerEvent<SVGSVGElement>) => { const r = e.currentTarget.getBoundingClientRect(); const px = ((e.clientX - r.left) / r.width) * W; const i = i0 + Math.round(((px - L) / (W - L - R)) * (dates.length - 1 - i0)); setHover(Math.max(i0, Math.min(dates.length - 1, i))); };
  const hv = hover ?? dates.length - 1;
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-1.5 text-xs">
        {PERIODS.map(([l, d]) => <button key={l} type="button" onClick={() => setDays(d)} className={`btn ${days === d ? "btn-gold" : "btn-ghost"} !px-2.5 !py-1`}>{l}</button>)}
        {smoothWin > 1 && <button type="button" onClick={() => setSmooth((v) => !v)} aria-pressed={smooth} className={`btn ${smooth ? "btn-gold" : "btn-ghost"} !px-2.5 !py-1`} title="Suaviza as linhas para ler a tendência; o valor mostrado abaixo é o bruto">{smooth ? "Suavizado" : "Bruto"}</button>}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full touch-none select-none" role="img" aria-label="Gráfico das notas de tendência de 0 a 100" onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)}>
        {BANDS.map(([a, b, c]) => <rect key={a} x={L} y={y(b)} width={W - L - R} height={y(a) - y(b)} fill={c} />)}
        {ticks.map((t) => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke={t === 50 ? "rgba(248,250,252,0.35)" : "rgba(148,163,184,0.15)"} strokeDasharray={t === 50 ? "4 3" : undefined} /><text x={L - 4} y={y(t) + 3} textAnchor="end" fontSize="9" fill="#94a3b8">{t}</text></g>)}
        {xt.map((i, k) => <text key={i} x={x(i)} y={H - 6} textAnchor={k === 0 ? "start" : k === xt.length - 1 ? "end" : "middle"} fontSize="9" fill="#94a3b8">{br(dates[i]).slice(3)}</text>)}
        {pv.length > 1 && !off.price && <path d={path(pr, py)} fill="none" stroke="#d4af37" strokeWidth="1" strokeDasharray="3 3" opacity="0.35" />}
        {lines.filter((l) => !off[l.id]).map((l) => <path key={l.id} d={path(l.values, y)} fill="none" stroke={l.color} strokeWidth={thin ? (l.width ? l.width * 0.7 : 1.1) : (l.width ?? 1.6)} strokeOpacity={l.width && l.width > 2 ? 1 : 0.85} strokeLinejoin="round" />)}
        {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} stroke="rgba(248,250,252,0.4)" />}
      </svg>
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {lines.map((l) => (
          <button key={l.id} type="button" onClick={() => setOff((o) => ({ ...o, [l.id]: !o[l.id] }))} className={off[l.id] ? "opacity-40" : ""}>
            <span className="mr-1 inline-block h-2 w-2 rounded-full" style={{ background: l.color }} />{l.label}: <b>{(() => { const raw = rawLines.find((r) => r.id === l.id)?.values[hv]; return raw === null || raw === undefined ? "—" : Math.round(raw as number); })()}</b>
          </button>
        ))}
        {price && <button type="button" onClick={() => setOff((o) => ({ ...o, price: !o.price }))} className={off.price ? "opacity-40" : ""}><span className="mr-1 inline-block h-2 w-2 rounded-full bg-gold" />Preço do BTC (log): <b>{pr[hv] ? `US$ ${Math.round(pr[hv] as number).toLocaleString("pt-BR")}` : "—"}</b></button>}
        <span className="text-muted">{br(dates[hv])}</span>
      </div>
    </div>
  );
}

/** Medidor 0–100 de tendência: vermelho (baixa forte) a verde (alta forte). */
export function TrendGauge({ score, band, size = "lg" }: { score: number | null; band: string | null; size?: "lg" | "sm" }) {
  const cx = 150, cy = 130, r = 110;
  const pt = (sc: number, rr = r) => { const a = Math.PI * (1 - sc / 100); return [cx + rr * Math.cos(a), cy - rr * Math.sin(a)]; };
  const seg = (a: number, b: number, color: string) => { const [x1, y1] = pt(a), [x2, y2] = pt(b); return <path key={a} d={`M${x1} ${y1} A${r} ${r} 0 0 1 ${x2} ${y2}`} stroke={color} strokeWidth="16" fill="none" />; };
  const [nx, ny] = score === null ? [cx, cy] : pt(score, r - 8);
  return (
    <svg viewBox="0 0 300 200" className={`mx-auto w-full ${size === "lg" ? "max-w-sm" : "max-w-[220px]"}`} role="img" aria-label={score === null ? "Indisponível" : `Nota ${Math.round(score)} de 100, ${band}`}>
      {seg(0, 20, "#ef4444")}{seg(20, 40, "#f59e0b")}{seg(40, 60, "#9fb0d8")}{seg(60, 80, "#84cc16")}{seg(80, 100, "#22c55e")}
      {score !== null && <><line x1={cx} y1={cy} x2={nx} y2={ny} stroke="#f8fafc" strokeWidth="3" strokeLinecap="round" /><circle cx={cx} cy={cy} r="6" fill="#f8fafc" /></>}
      <text x={cx} y={cy + 44} textAnchor="middle" fontSize="38" fontWeight="700" fill="#f8fafc">{score === null ? "—" : Math.round(score)}</text>
      <text x={cx} y={cy + 64} textAnchor="middle" fontSize="13" fill="#d4af37">{band ?? "indisponível"}</text>
    </svg>
  );
}
