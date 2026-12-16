/** Correlação de Pearson entre duas séries, usando só os pontos em que as duas têm valor. Exige no mínimo `min` pontos. */
export function pearson(a: (number | null)[], b: (number | null)[], from: number, to: number, min = 30): number | null {
  let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
  for (let i = from; i <= to; i++) {
    const x = a[i], y = b[i];
    if (x === null || x === undefined || y === null || y === undefined || !Number.isFinite(x) || !Number.isFinite(y)) continue;
    n++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
  }
  if (n < min) return null;
  const vx = sxx - (sx * sx) / n, vy = syy - (sy * sy) / n;
  if (vx <= 1e-12 || vy <= 1e-12) return null;
  return (sxy - (sx * sy) / n) / Math.sqrt(vx * vy);
}

/** Entre as linhas, a de maior correlação com o log do preço na janela [from, to]. */
export function corrWinner(lines: { id: string; label: string; color: string; values: (number | null)[] }[], price: (number | null)[], from: number, to: number) {
  const lp = price.map((p) => (p !== null && p !== undefined && p > 0 ? Math.log(p) : null));
  let best: { id: string; label: string; color: string; r: number } | null = null;
  for (const l of lines) { const r = pearson(l.values, lp, from, to); if (r !== null && (!best || r > best.r)) best = { id: l.id, label: l.label, color: l.color, r }; }
  return best;
}
