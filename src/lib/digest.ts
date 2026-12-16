import { db, now, type UserRow } from "./db";
import { loadTendencia } from "./tendencia-load";
import { buildResumo } from "./tendencia-resumo";
import { getBtcSpot } from "./spot";
import { getHourly } from "./macro";
import { getQuantumNow } from "./quantico";
import { mailEnabled, sendMail } from "./mail";
import { btcDrop, dailyEmail, urgentEmail, urgentFindings, type DailyData, type Finding } from "./digest-calc";

/**
 * E-mails do NIZA HUB: resumo diário do Bitcoin Intelligence às 8h (Brasília) e alerta urgente (queda de 5% ou mais do Bitcoin em 24 h,
 * ou sinal grave na frente pós-quântica). Só para Premium (e administradores) que ligaram em Configurações; o administrador começa ligado.
 */
type Sender = (to: string, mail: { subject: string; html: string; text: string }) => Promise<void>;
const defaultSend: Sender = (to, m) => sendMail({ to, ...m });
const base = () => (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");

function ensure() { db().exec("CREATE TABLE IF NOT EXISTS digest_prefs (user_id INTEGER PRIMARY KEY, daily INTEGER NOT NULL DEFAULT 0, urgent INTEGER NOT NULL DEFAULT 0)"); }
export interface Prefs { daily: boolean; urgent: boolean }
export function getPrefs(u: { id: number; role: string }): Prefs {
  ensure();
  const r = db().prepare("SELECT daily, urgent FROM digest_prefs WHERE user_id = ?").get(u.id) as { daily: number; urgent: number } | undefined;
  if (!r) return { daily: u.role === "admin", urgent: u.role === "admin" };
  return { daily: r.daily === 1, urgent: r.urgent === 1 };
}
export function setPrefs(userId: number, p: Prefs) {
  ensure();
  db().prepare("INSERT INTO digest_prefs (user_id, daily, urgent) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET daily = excluded.daily, urgent = excluded.urgent").run(userId, p.daily ? 1 : 0, p.urgent ? 1 : 0);
}
function recipients(kind: "daily" | "urgent"): UserRow[] {
  const users = db().prepare("SELECT * FROM users WHERE plan = 'pro' AND (role = 'admin' OR plan_expires_at IS NULL OR plan_expires_at > ?)").all(now()) as UserRow[];
  return users.filter((u) => getPrefs(u)[kind]);
}

const LABEL: Record<string, string> = { chain: "On-chain", ta: "Análise técnica", etf: "ETFs", flow: "Rotação de capital", deriv: "Derivativos", macro: "Macro", quantum: "Pós-quântico" };

async function btcNow(): Promise<{ usd: number; pct24: number | null } | null> {
  try {
    const spot = (await getBtcSpot()).data;
    if (!spot) return null;
    let pct: number | null = null;
    try { const h = (await getHourly()).data; pct = btcDrop(h ?? null, spot.usd, Math.floor(Date.now() / 1000))?.pct ?? null; } catch { /* sem variação */ }
    return { usd: spot.usd, pct24: pct };
  } catch { return null; }
}

export async function buildDailyData(): Promise<DailyData> {
  const t = (await loadTendencia()).data;
  if (!t) throw new Error("o Bitcoin Intelligence não carregou agora");
  const r = buildResumo(t.pillars, t.final.score, t.flowExtra?.trava ?? false);
  const q = t.quantumExtra?.now ?? null;
  return {
    score: t.final.score, band: t.final.band, meaning: r.overallMeaning, why: r.overallWhy.slice(0, 4),
    pillars: (Object.keys(LABEL) as (keyof typeof t.pillars)[]).map((k) => ({ label: LABEL[k], score: t.pillars[k].available ? t.pillars[k].score : null, band: t.pillars[k].available ? t.pillars[k].band : null })),
    btc: await btcNow(),
    quantum: q ? { prsActive: q.prsActive, topics30: q.topics30, news7: q.news7 } : null,
  };
}

export async function runDaily(send: Sender = defaultSend): Promise<{ sent: number; failed: number }> {
  const day = spDay();
  const users = recipients("daily").filter((u) => getRun(`digest-daily-u${u.id}`) !== day); // quem já recebeu hoje não recebe de novo
  if (!users.length) return { sent: 0, failed: 0 };
  const data = await buildDailyData();
  let sent = 0, failed = 0;
  for (const u of users) {
    try { await send(u.email, dailyEmail(u.name, data, base())); setRun(`digest-daily-u${u.id}`, day); sent++; } catch (e) { failed++; console.error("[resumo] falha ao enviar", u.id, e instanceof Error ? e.message : e); }
  }
  return { sent, failed };
}

export async function currentFindings(): Promise<Finding[]> {
  let drop: ReturnType<typeof btcDrop> = null, spot: number | null = null;
  try {
    spot = (await getBtcSpot()).data?.usd ?? null;
    drop = btcDrop((await getHourly()).data ?? null, spot, Math.floor(Date.now() / 1000));
  } catch { /* sem preço: não alerta */ }
  let quantum = null;
  try { quantum = (await getQuantumNow()).data; } catch { /* sem dados: não alerta */ }
  return urgentFindings({ drop, spot, quantum });
}

const spDay = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const spHour = () => Number(new Intl.DateTimeFormat("en-GB", { timeZone: "America/Sao_Paulo", hour: "2-digit", hour12: false }).format(new Date())) % 24;
const getRun = (name: string) => (db().prepare("SELECT day FROM job_runs WHERE name = ?").get(name) as { day: string } | undefined)?.day;
const setRun = (name: string, day: string) => db().prepare("INSERT INTO job_runs (name, day) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET day = excluded.day").run(name, day);

/** Alerta urgente: no máximo um e-mail por tipo por dia (Brasília), para não encher a caixa de entrada. */
export async function runUrgent(send: Sender = defaultSend): Promise<{ sent: number; findings: number }> {
  const day = spDay();
  const all = await currentFindings();
  const fresh = all.filter((f) => getRun(`urgent-${f.kind}`) !== day);
  if (!fresh.length) return { sent: 0, findings: 0 };
  let sent = 0;
  for (const u of recipients("urgent")) {
    try { await send(u.email, urgentEmail(u.name, fresh, base())); sent++; } catch (e) { console.error("[urgente] falha ao enviar", u.id, e instanceof Error ? e.message : e); }
  }
  if (sent > 0) for (const f of fresh) setRun(`urgent-${f.kind}`, day);
  return { sent, findings: fresh.length };
}

/** E-mail de teste para o próprio usuário. O de alerta mostra os achados reais de agora, ou um exemplo marcado como teste se não houver nenhum. */
export async function sendTest(user: { name: string; email: string }, kind: "daily" | "urgent", send: Sender = defaultSend): Promise<{ real: boolean }> {
  if (kind === "daily") { await send(user.email, dailyEmail(user.name, await buildDailyData(), base(), true)); return { real: true }; }
  const f = await currentFindings();
  const findings: Finding[] = f.length ? f : [{ kind: "btc", title: "Teste do alerta urgente: nenhum evento grave detectado agora", detail: "Se você recebeu este e-mail, o envio de alertas está funcionando. Um alerta de verdade traz o motivo (queda de 5% ou mais do Bitcoin em 24 horas, ou sinal grave na parte quântica) e os links das fontes.", links: [] }];
  await send(user.email, urgentEmail(user.name, findings, base(), true));
  return { real: f.length > 0 };
}

const g = globalThis as unknown as { __digestTimer?: NodeJS.Timeout };
/** Confere a cada 5 minutos: alerta urgente sempre; resumo uma vez por dia, a partir das 8h (Brasília). */
export function startDigestJob(): void {
  if (g.__digestTimer) return;
  if (!mailEnabled()) { console.log("[resumo] E-mail não configurado: resumo diário e alertas desativados."); return; }
  const tick = async () => {
    const day = spDay();
    if (spHour() >= 8 && getRun("digest-daily") !== day) {
      const r = await runDaily();
      if (r.failed === 0) setRun("digest-daily", day); // se algum envio falhou, tenta de novo em 5 min só para quem ainda não recebeu
      if (r.sent > 0) console.log(`[resumo] ${r.sent} resumo(s) diário(s) enviado(s).`);
    }
    const u = await runUrgent();
    if (u.sent > 0) console.log(`[urgente] ${u.sent} alerta(s) enviado(s).`);
  };
  const safe = () => tick().catch((e) => console.error("[resumo] erro:", e instanceof Error ? e.message : e));
  setTimeout(safe, 120 * 1000).unref?.();
  g.__digestTimer = setInterval(safe, 5 * 60 * 1000);
  g.__digestTimer.unref?.();
}
