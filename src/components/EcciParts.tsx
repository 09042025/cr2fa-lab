import type { Cell } from "@/lib/ecci-calc";
import { usdMi } from "@/lib/fmt-usd";

const nb = (v: number, d = 0) => v.toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d });
export const miFmt = (v: number | null) => (v === null ? "indisponível" : usdMi(v));

export function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "up" | "down" | "gold" | "muted" }) {
  const c = tone === "up" ? "text-up" : tone === "down" ? "text-down" : tone === "gold" ? "text-gold-soft" : tone === "muted" ? "text-muted" : "";
  return (
    <div className="rounded-lg border border-line bg-panel-2 p-3">
      <p className="text-[11px] uppercase tracking-wide text-muted">{label}</p>
      <p className={`mt-1 text-lg font-semibold ${c}`}>{value}</p>
      {sub && <p className="mt-0.5 text-[11px] text-muted">{sub}</p>}
    </div>
  );
}

/** Medidor semicircular de 0 a 100. Sem nota, mostra "indisponível" em vez de zero. */
export function Gauge({ score, band }: { score: number | null; band: string | null }) {
  const cx = 150, cy = 140, r = 110;
  const pt = (s: number, rr = r) => { const a = Math.PI * (1 - s / 100); return [cx + rr * Math.cos(a), cy - rr * Math.sin(a)]; };
  const seg = (a: number, b: number, color: string) => { const [x1, y1] = pt(a), [x2, y2] = pt(b); return <path key={a} d={`M${x1} ${y1} A${r} ${r} 0 0 1 ${x2} ${y2}`} stroke={color} strokeWidth="16" fill="none" />; };
  const [nx, ny] = score === null ? [cx, cy] : pt(score, r - 22);
  return (
    <svg viewBox="0 0 300 170" className="mx-auto w-full max-w-sm" role="img" aria-label={score === null ? "ECCI Cycle Risk indisponível" : `ECCI Cycle Risk ${Math.round(score)} de 100, ${band}`}>
      {seg(0, 20, "#3b82f6")}{seg(20, 40, "#22c55e")}{seg(40, 60, "#9fb0d8")}{seg(60, 80, "#f59e0b")}{seg(80, 100, "#ef4444")}
      {score !== null && <><line x1={cx} y1={cy} x2={nx} y2={ny} stroke="#f8fafc" strokeWidth="3" strokeLinecap="round" /><circle cx={cx} cy={cy} r="6" fill="#f8fafc" /></>}
      <text x={cx} y={cy - 28} textAnchor="middle" fontSize="30" fontWeight="700" fill="#f8fafc">{score === null ? "—" : Math.round(score)}</text>
      <text x={cx} y={cy + 22} textAnchor="middle" fontSize="12" fill="#d4af37">{band ?? "indisponível"}</text>
    </svg>
  );
}

/** Heatmap: verde = entrada, vermelho = saída, cinza = sem dado. Intensidade proporcional à magnitude (escala dinâmica por matriz). */
export function Heatmap({ rows, cols, cells, metric, unit = "mi" }: { rows: string[]; cols: string[]; cells: (Cell | null)[][]; metric: "mean" | "median" | "pos"; unit?: string }) {
  const val = (c: Cell | null) => (c === null ? null : c[metric]);
  const all = cells.flat().map(val).filter((v): v is number => v !== null);
  const max = metric === "pos" ? 50 : Math.max(1, ...all.map((v) => Math.abs(v)));
  const bg = (v: number | null) => {
    if (v === null) return "rgba(148,163,184,0.12)";
    const t = Math.min(1, Math.abs(metric === "pos" ? v - 50 : v) / max);
    const pos = (metric === "pos" ? v - 50 : v) >= 0;
    return pos ? `rgba(34,197,94,${0.12 + t * 0.6})` : `rgba(239,68,68,${0.12 + t * 0.6})`;
  };
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[520px] border-separate border-spacing-1 text-center text-[11px]">
        <thead><tr><th />{cols.map((c) => <th key={c} className="font-medium text-muted">{c}</th>)}</tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r}>
              <th className="pr-1 text-right font-medium text-muted">{r}</th>
              {cols.map((c, j) => {
                const cell = cells[i][j], v = val(cell);
                return <td key={c} className="rounded px-1 py-1.5" style={{ background: bg(v) }} title={cell ? `${r} · ${c}: média ${usdMi(cell.mean)}, mediana ${usdMi(cell.median)}, ${nb(cell.pos)}% positivos, ${cell.n} observações${cell.n < 8 ? " (amostra pequena)" : ""}` : `${r} · ${c}: sem dados`}>{v === null ? "—" : metric === "pos" ? `${nb(v)}%` : nb(v)}{cell && cell.n < 8 ? "*" : ""}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1 text-[11px] text-muted">Valores em {metric === "pos" ? "% de pregões com entrada" : `US$ ${unit === "mi" ? "milhões" : unit}`}. * = menos de 8 observações. A escala de cor é dinâmica em cada matriz. Passe o cursor/dedo para ver média, mediana e quantidade de observações.</p>
    </div>
  );
}
