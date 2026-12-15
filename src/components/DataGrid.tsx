import type { ReactNode } from "react";

/**
 * Tabela responsiva e simétrica: no computador vira colunas alinhadas; no celular cada linha vira um bloco
 * (título em cima e os valores em colunas iguais, cada um com seu rótulo), sem rolagem lateral.
 */
export interface GridCol { label: string; wide?: boolean }
export type GridRow = { key: string; heading: string } | { key: string; cells: ReactNode[]; tone?: string[] };

export function DataGrid({ cols, template, mCols, rows }: { cols: GridCol[]; template: string; mCols: number; rows: GridRow[] }) {
  const style = { ["--cols" as string]: template } as React.CSSProperties;
  const mGrid = mCols === 2 ? "grid-cols-2" : mCols === 4 ? "grid-cols-4" : "grid-cols-3";
  return (
    <div className="text-xs" style={style}>
      <div className="hidden gap-x-3 border-b border-line pb-1 font-semibold text-muted sm:grid sm:[grid-template-columns:var(--cols)]">
        {cols.map((c, i) => <div key={c.label} className={i === 0 || c.wide ? "text-left" : "text-right"}>{c.label}</div>)}
      </div>
      {rows.map((r) => "heading" in r ? (
        <div key={r.key} className="border-b border-line pb-1 pt-4 text-[11px] font-semibold uppercase tracking-wide text-gold-soft">{r.heading}</div>
      ) : (
        <div key={r.key} className="grid gap-x-3 gap-y-1.5 border-b border-line py-2.5 sm:items-start sm:[grid-template-columns:var(--cols)]">
          <div className="sm:contents">
            <div className="font-medium text-white sm:font-normal">{r.cells[0]}</div>
            <div className={`mt-1.5 grid gap-x-2 gap-y-2 sm:contents ${mGrid}`}>
              {r.cells.slice(1).map((c, i) => {
                const col = cols[i + 1];
                const wide = !!col?.wide;
                return (
                  <div key={col?.label ?? i} className={`${wide ? `${mCols === 2 ? "col-span-2" : mCols === 4 ? "col-span-4" : "col-span-3"} text-left text-muted` : "text-left sm:text-right"}`}>
                    <span className="block text-[10px] uppercase tracking-wide text-muted sm:hidden">{col?.label}</span>
                    <span className={r.tone?.[i + 1] ?? ""}>{c}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
