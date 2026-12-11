/**
 * Simulador de liquidação na Aave (garantia em BTC, dívida em stablecoin).
 * HF = valor da garantia × limiar de liquidação ÷ dívida. Com a garantia toda em BTC, o HF é proporcional ao preço do BTC.
 */
export interface AaveInput {
  price: number;       // preço atual do BTC (US$)
  hf: number;          // Health Factor inicial
  amortPct: number;    // % da dívida paga (0–99)
  collatPct: number;   // % de BTC adicionado à garantia (0–1000)
  futurePrice: number; // preço simulado do BTC (US$)
}

export interface AaveResult {
  hfNew: number;
  liqPrice: number;
  liqPriceBefore: number;
  liqReduction: number;
  dropSupported: number; // fração (0–1) que o BTC pode cair até a liquidação
  hfFuture: number;
}

export function aaveSim(i: AaveInput): AaveResult | null {
  if (!(i.price > 0) || !(i.hf > 0) || i.amortPct < 0 || i.amortPct >= 100 || i.collatPct < 0 || !(i.futurePrice >= 0)) return null;
  const hfNew = (i.hf * (1 + i.collatPct / 100)) / (1 - i.amortPct / 100);
  const liqPriceBefore = i.price / i.hf;
  const liqPrice = i.price / hfNew;
  return {
    hfNew,
    liqPrice,
    liqPriceBefore,
    liqReduction: liqPriceBefore - liqPrice,
    dropSupported: 1 - 1 / hfNew,
    hfFuture: hfNew * (i.futurePrice / i.price),
  };
}

export type HfLevel = { label: string; tone: "up" | "warn" | "down" };
export function hfLevel(hf: number): HfLevel {
  if (hf < 1) return { label: "Posição liquidável: HF abaixo de 1", tone: "down" };
  if (hf < 1.2) return { label: "Risco muito alto de liquidação", tone: "down" };
  if (hf < 1.5) return { label: "Atenção: margem de segurança curta", tone: "warn" };
  return { label: "Margem de segurança ampla", tone: "up" };
}
