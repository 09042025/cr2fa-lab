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

type Mail = { subject: string; html: string; text: string };
const first = (name: string) => name.trim().split(/\s+/)[0] || "";
const app = () => process.env.APP_NAME || "NIZA INVEST";
const wrap = (inner: string, foot: string) => `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#1a1a1a"><h2 style="color:#b8860b">${esc(app())}</h2>${inner}<p style="font-size:12px;color:#777">${foot}</p></div>`;
const FOOT = "Informativo, não é recomendação de investimento. Leitura por regras, sem backtest. Para parar de receber, desligue em Configurações.";

export interface VarChange { label: string; now: string | null; prev: string | null; sig: number | null; sigPrev: number | null }
export interface PillarChange { label: string; score: number | null; band: string | null; prevScore: number | null; asOf: string | null; prevAsOf: string | null; key: VarChange[]; movers: VarChange[] }
export interface Rotation { from: string; to: string; out: string[]; into: string[]; exchange: string | null }
export interface DailyData {
  score: number | null; band: string | null; prevScore: number | null; meaning: string; why: string[];
  pillars: PillarChange[];
  rotation: Rotation | null;
  btc: { usd: number; pct24: number | null } | null;
  quantum: { prsActive: number | null; topics30: number | null; news7: number | null } | null;
}
type VarLike = { id: string; label: string; weight: number; available: boolean; value: string | null; prev1?: string | null; signal: number | null; sig1?: number | null };

/** Indicadores-chave (sempre aparecem, se existirem) e os que mais mudaram de sinal desde o dado anterior. */
export function changesOf(vars: VarLike[], keyIds: string[]): { key: VarChange[]; movers: VarChange[] } {
  const toCh = (v: VarLike): VarChange => ({ label: v.label, now: v.value, prev: v.prev1 ?? null, sig: v.signal, sigPrev: v.sig1 ?? null });
  const key = keyIds.map((id) => vars.find((v) => v.id === id && v.available && v.value !== null)).filter((v): v is VarLike => !!v).map(toCh);
  const used = new Set(keyIds);
  const movers = vars
    .filter((v) => !used.has(v.id) && v.available && v.weight > 0 && v.value !== null && v.signal !== null && v.sig1 !== null && v.sig1 !== undefined && Math.abs(v.signal - v.sig1) >= 0.05)
    .sort((x, y) => Math.abs((y.signal as number) - (y.sig1 as number)) * y.weight - Math.abs((x.signal as number) - (x.sig1 as number)) * x.weight)
    .slice(0, 3).map(toCh);
  return { key, movers };
}

const sgn = (v: number, d = 1) => `${v >= 0 ? "+" : "−"}${nb1(Math.abs(v), d)}`;
const brDate = (iso: string | null) => (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : null);
const fmtVar = (c: VarChange) => {
  const move = c.prev !== null && c.now !== null ? (c.prev === c.now ? `${c.now} (igual ao dia anterior)` : `${c.prev} → ${c.now}`) : `${c.now ?? "indisponível"} (dia anterior indisponível)`;
  const sig = c.sig !== null && c.sigPrev !== null ? ` | sinal ${sgn(c.sigPrev, 2)} → ${sgn(c.sig, 2)} (${c.sig > c.sigPrev + 0.0499 ? "melhorou" : c.sig < c.sigPrev - 0.0499 ? "piorou" : "estável"})` : c.sig !== null ? ` | sinal ${sgn(c.sig, 2)}` : "";
  return `${c.label}: ${move}${sig}`;
};
const scoreLine = (p: PillarChange) => {
  if (p.score === null) return `${p.label}: indisponível`;
  const d = p.prevScore !== null ? ` (era ${nb1(p.prevScore)}${brDate(p.prevAsOf) ? ` em ${brDate(p.prevAsOf)}` : ""}; ${p.score - p.prevScore >= 0 ? "▲" : "▼"} ${sgn(p.score - p.prevScore)})` : " (sem comparação)";
  return `${p.label}: ${nb1(p.score)} - ${p.band}${d}`;
};

/** Texto "o dinheiro saiu daqui e foi para ali": grupos que reduziram ou aumentaram saldo na janela, e o saldo das corretoras. */
export function rotationOf(sold: { from: string; to: string; rows: { id: string; label: string; btc: number | null; usdMi: number | null }[] } | null): Rotation | null {
  if (!sold) return null;
  const fmt = (r: { label: string; btc: number | null; usdMi: number | null }) => `${r.label}: ${r.btc === null ? "indisponível" : `${sgn(r.btc, 0)} BTC`}${r.usdMi === null ? "" : ` (${sgn(r.usdMi, 0)} US$ mi)`}`;
  const rows = sold.rows.filter((r) => r.btc !== null && r.id !== "exch");
  const out = rows.filter((r) => (r.btc as number) < 0).sort((a, b) => (a.btc as number) - (b.btc as number)).map(fmt);
  const into = rows.filter((r) => (r.btc as number) > 0).sort((a, b) => (b.btc as number) - (a.btc as number)).map(fmt);
  const ex = sold.rows.find((r) => r.id === "exch" && r.btc !== null);
  const exchange = ex ? (ex.btc as number) < 0 ? `Corretoras: saíram ${nb1(Math.abs(ex.btc as number), 0)} BTC (saques: favorável)` : `Corretoras: entraram ${nb1(ex.btc as number, 0)} BTC (depósitos: pressão de venda)` : null;
  return { from: sold.from, to: sold.to, out, into, exchange };
}

const arrowColor = (c: VarChange) => (c.sig !== null && c.sigPrev !== null ? (c.sig > c.sigPrev + 0.0499 ? "#15803d" : c.sig < c.sigPrev - 0.0499 ? "#b91c1c" : "#555") : "#555");

export function dailyEmail(name: string, d: DailyData, base: string, test = false): Mail {
  const hello = first(name) ? `Olá, ${first(name)}!` : "Olá!";
  const link = `${base}/painel/cripto/tendencia`;
  const btc = d.btc ? `Bitcoin: US$ ${nb1(d.btc.usd)}${d.btc.pct24 === null ? "" : ` (${sgn(d.btc.pct24 * 100, 1)}% em 24 h)`}` : "Bitcoin: preço indisponível agora";
  const q = d.quantum ? `Pós-quântico: ${d.quantum.prsActive ?? "indisponível"} PRs de BIPs em 30 dias, ${d.quantum.topics30 ?? "indisponível"} tópicos no Delving Bitcoin, ${d.quantum.news7 ?? "indisponível"} manchetes em 7 dias.` : "Pós-quântico: indisponível agora.";
  const delta = d.score !== null && d.prevScore !== null ? ` (dia anterior: ${nb1(d.prevScore)}; ${d.score - d.prevScore >= 0 ? "▲" : "▼"} ${sgn(d.score - d.prevScore)})` : "";
  const head = d.score === null ? "Nota geral indisponível agora (dados insuficientes)." : `Nota geral: ${nb1(d.score)} de 100 (${d.band})${delta}.`;
  const subject = `${test ? "[TESTE] " : ""}Resumo do dia - Bitcoin Intelligence: ${d.score === null ? "indisponível" : `${nb1(d.score)} (${d.band})${d.prevScore !== null ? `, ${d.score - d.prevScore >= 0 ? "▲" : "▼"}${sgn(d.score - d.prevScore)}` : ""}`}`;
  const rot = d.rotation;
  const textRot = rot ? [`Rotação de capital (${rot.from} a ${rot.to}):`, rot.out.length ? `  Saiu de: ${rot.out.join("; ")}` : "  Saiu de: nenhum grupo reduziu saldo na janela", rot.into.length ? `  Foi para: ${rot.into.join("; ")}` : "  Foi para: nenhum grupo aumentou saldo na janela", ...(rot.exchange ? [`  ${rot.exchange}`] : [])].join("\n") : "Rotação de capital: indisponível agora.";
  const textPil = d.pillars.map((p) => [scoreLine(p), ...p.key.map((c) => `   • ${fmtVar(c)}`), ...p.movers.map((c) => `   • ${fmtVar(c)}`), ...(p.score !== null && !p.key.length && !p.movers.length ? ["   • sem mudança relevante nos indicadores"] : [])].join("\n")).join("\n\n");
  const text = `${hello}\n\n${head}\n${d.meaning}\n\n${btc}\n\nO QUE MUDOU (comparação com o dado do dia anterior de cada indicador):\n\n${textPil}\n\n${textRot}\n\n${q}\n\nPor que essa nota:\n${d.why.map((x) => `• ${x}`).join("\n")}\n\nAbrir: ${link}\n\n${FOOT}`;
  const li = (c: VarChange) => `<li style="margin:2px 0;color:${arrowColor(c)}"><span style="color:#1a1a1a">${esc(fmtVar(c))}</span></li>`;
  const htmlPil = d.pillars.map((p) => `<p style="margin:12px 0 2px"><b>${esc(scoreLine(p))}</b></p>${p.key.length || p.movers.length ? `<ul style="margin:0;padding-left:18px">${[...p.key, ...p.movers].map(li).join("")}</ul>` : p.score !== null ? '<p style="margin:0;color:#555;font-size:13px">sem mudança relevante nos indicadores</p>' : ""}`).join("");
  const htmlRot = rot ? `<p><b>Rotação de capital</b> <span style="color:#555">(${esc(rot.from)} a ${esc(rot.to)})</span></p><ul style="margin:0;padding-left:18px"><li><b>Saiu de:</b> ${esc(rot.out.join("; ") || "nenhum grupo reduziu saldo na janela")}</li><li><b>Foi para:</b> ${esc(rot.into.join("; ") || "nenhum grupo aumentou saldo na janela")}</li>${rot.exchange ? `<li>${esc(rot.exchange)}</li>` : ""}</ul>` : "<p><b>Rotação de capital:</b> indisponível agora.</p>";
  const html = wrap(`<p>${esc(hello)}</p>${test ? '<p style="background:#fff3cd;padding:8px;border-radius:6px"><b>E-mail de teste</b>: assim será o resumo das 8h.</p>' : ""}<p><b>${esc(head)}</b><br>${esc(d.meaning)}</p><p>${esc(btc)}</p><p style="font-size:15px"><b>O que mudou</b> <span style="color:#555;font-size:12px">(comparação com o dado do dia anterior de cada indicador; verde = melhorou, vermelho = piorou)</span></p>${htmlPil}${htmlRot}<p>${esc(q)}</p><p><b>Por que essa nota</b></p><ul>${d.why.map((x) => `<li>${esc(x)}</li>`).join("")}</ul><p><a href="${esc(link)}" style="display:inline-block;background:#d4a82f;color:#111;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:bold">Abrir o Bitcoin Intelligence</a></p>`, FOOT);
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
