/** Valor em US$ milhões escrito de forma legível: a partir de mil milhões vira "bi" (ex.: 49751 → "US$ 49,75 bi"). */
export function usdMi(v: number, sign = false): string {
  const neg = v < 0, pos = v > 0;
  const a = Math.abs(v);
  const pre = neg ? "−" : sign && pos ? "+" : "";
  if (a >= 1000) return `${pre}US$ ${(a / 1000).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} bi`;
  return `${pre}US$ ${a.toLocaleString("pt-BR", { maximumFractionDigits: 0 })} mi`;
}
