import type { QuantumNow } from "./quantico-calc";

/**
 * Regras e textos dos e-mails do NIZA HUB: resumo diário do Bitcoin Intelligence e alerta urgente.
 * Funções puras (sem banco, sem rede) para poderem ser testadas.
 */
export const BTC_DROP_LIMIT = -0.05;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const nb1 = (v: number, d = 0) => v.toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d });

/** Variação do preço em ~24 h: preço atual contra a abertura da vela horária mais próxima de 24 h atrás (Kraken: [t, abertura, ...]). */
export function btcDrop(candles: number[][] | null, spot: number | null, nowSec: number): { pct: number; ref: number } | null {
  if (!candles?.length || spot === null || !Number.isFinite(spot) || spot <= 0) return null;
  const target = nowSec - 86400;
  let best: number[] | null = null;
  for (const c of candles) if (c[0] <= target && (!best || c[0] > best[0])) best = c;
  if (!best || target - best[0] > 2 * 3600 || !(best[1] > 0)) return null;
  return { pct: spot / best[1] - 1, ref: best[1] };
}

export interface Finding { kind: "btc" | "quantum"; title: string; detail: string; links: { label: string; url: string }[] }

export function urgentFindings(a: { drop: { pct: number; ref: number } | null; spot: number | null; quantum: QuantumNow | null; limit?: number }): Finding[] {
  const out: Finding[] = [];
  const lim = a.limit ?? BTC_DROP_LIMIT;
  if (a.drop && a.drop.pct <= lim && a.spot !== null) {
    out.push({ kind: "btc", title: `Bitcoin caiu ${nb1(Math.abs(a.drop.pct) * 100, 1)}% em 24 horas`, detail: `Preço agora: US$ ${nb1(a.spot)} (há 24 h: US$ ${nb1(a.drop.ref)}).`, links: [] });
  }
  const q = a.quantum;
  if (q) {
    const ratio = q.news7 !== null && q.news30 !== null && q.news30 >= 5 ? q.news7 / Math.max(1e-9, (q.news30 * 7) / 30) : null;
    const hot = q.hot ?? [];
    if (hot.length) out.push({ kind: "quantum", title: "Manchete sobre possível ataque quântico ao Bitcoin", detail: "Alerta automático por palavras-chave nas manchetes das últimas 36 horas; confirme na fonte antes de agir, pode ser falso alarme.", links: hot.map((h) => ({ label: h.title, url: h.url })) });
    else if (ratio !== null && ratio >= 4 && (q.news7 ?? 0) >= 12) out.push({ kind: "quantum", title: "Pico de manchetes sobre computação quântica e Bitcoin", detail: `${q.news7} manchetes nos últimos 7 dias, ${nb1(ratio, 1)}x a média semanal dos últimos 30 dias. Mede atenção, não a existência de um ataque.`, links: [] });
  }
  return out;
}

export interface DailyData {
  score: number | null; band: string | null; meaning: string; why: string[];
  pillars: { label: string; score: number | null; band: string | null }[];
  btc: { usd: number; pct24: number | null } | null;
  quantum: { prsActive: number | null; topics30: number | null; news7: number | null } | null;
}
type Mail = { subject: string; html: string; text: string };
const first = (name: string) => name.trim().split(/\s+/)[0] || "";
const app = () => process.env.APP_NAME || "NIZA INVEST";
const wrap = (inner: string, foot: string) => `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#1a1a1a"><h2 style="color:#b8860b">${esc(app())}</h2>${inner}<p style="font-size:12px;color:#777">${foot}</p></div>`;
const FOOT = "Informativo, não é recomendação de investimento. Leitura por regras, sem backtest. Para parar de receber, desligue em Configurações.";

export function dailyEmail(name: string, d: DailyData, base: string, test = false): Mail {
  const hello = first(name) ? `Olá, ${first(name)}!` : "Olá!";
  const link = `${base}/painel/cripto/tendencia`;
  const pil = d.pillars.map((p) => `${p.label}: ${p.score === null ? "indisponível" : `${nb1(p.score)} (${p.band})`}`);
  const btc = d.btc ? `Bitcoin: US$ ${nb1(d.btc.usd)}${d.btc.pct24 === null ? "" : ` (${d.btc.pct24 >= 0 ? "+" : "−"}${nb1(Math.abs(d.btc.pct24) * 100, 1)}% em 24 h)`}` : "Bitcoin: preço indisponível agora";
  const q = d.quantum ? `Pós-quântico: ${d.quantum.prsActive ?? "indisponível"} PRs de BIPs em 30 dias, ${d.quantum.topics30 ?? "indisponível"} tópicos no Delving Bitcoin, ${d.quantum.news7 ?? "indisponível"} manchetes em 7 dias.` : "Pós-quântico: indisponível agora.";
  const head = d.score === null ? "Nota geral indisponível agora (dados insuficientes)." : `Nota geral: ${nb1(d.score)} de 100 (${d.band}).`;
  const subject = `${test ? "[TESTE] " : ""}Resumo do dia - Bitcoin Intelligence: ${d.score === null ? "indisponível" : `${nb1(d.score)} (${d.band})`}`;
  const text = `${hello}\n\n${head}\n${d.meaning}\n\n${btc}\n\nPilares:\n${pil.map((x) => `• ${x}`).join("\n")}\n\nPor que essa nota:\n${d.why.map((x) => `• ${x}`).join("\n")}\n\n${q}\n\nAbrir: ${link}\n\n${FOOT}`;
  const html = wrap(`<p>${esc(hello)}</p>${test ? '<p style="background:#fff3cd;padding:8px;border-radius:6px"><b>E-mail de teste</b>: assim será o resumo das 8h.</p>' : ""}<p><b>${esc(head)}</b><br>${esc(d.meaning)}</p><p>${esc(btc)}</p><p><b>Pilares</b></p><ul>${pil.map((x) => `<li>${esc(x)}</li>`).join("")}</ul><p><b>Por que essa nota</b></p><ul>${d.why.map((x) => `<li>${esc(x)}</li>`).join("")}</ul><p>${esc(q)}</p><p><a href="${esc(link)}" style="display:inline-block;background:#d4a82f;color:#111;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:bold">Abrir o Bitcoin Intelligence</a></p>`, FOOT);
  return { subject, text, html };
}

export function urgentEmail(name: string, findings: Finding[], base: string, test = false): Mail {
  const hello = first(name) ? `Olá, ${first(name)}!` : "Olá!";
  const link = `${base}/painel/cripto/tendencia`;
  const subject = `${test ? "[TESTE] " : ""}[URGENTE] ${findings.map((f) => f.title).join(" | ")}`;
  const text = `${hello}\n\nALERTA URGENTE\n\n${findings.map((f) => `• ${f.title}\n  ${f.detail}${f.links.length ? `\n  ${f.links.map((l) => `${l.label} - ${l.url}`).join("\n  ")}` : ""}`).join("\n\n")}\n\nAbrir: ${link}\n\n${FOOT}`;
  const html = wrap(`<p style="background:#b91c1c;color:#fff;padding:10px 14px;border-radius:6px;font-weight:bold;font-size:16px">ALERTA URGENTE${test ? " (TESTE)" : ""}</p><p>${esc(hello)}</p>${findings.map((f) => `<p><b>${esc(f.title)}</b><br>${esc(f.detail)}${f.links.map((l) => `<br><a href="${esc(l.url)}">${esc(l.label)}</a>`).join("")}</p>`).join("")}<p><a href="${esc(link)}" style="display:inline-block;background:#d4a82f;color:#111;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:bold">Abrir o Bitcoin Intelligence</a></p>`, FOOT);
  return { subject, text, html };
}
