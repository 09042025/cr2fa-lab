"use client";
import { useState } from "react";

/** Preferências do resumo diário (8h) e do alerta urgente por e-mail, com botões de teste. */
export function DigestSettings({ daily: d0, urgent: u0, mailOn }: { daily: boolean; urgent: boolean; mailOn: boolean }) {
  const [daily, setDaily] = useState(d0), [urgent, setUrgent] = useState(u0);
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const call = async (url: string, body: unknown) => {
    setBusy(true); setMsg(null);
    try {
      const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      setMsg({ ok: r.ok, t: r.ok ? j.message ?? "Pronto." : j.error ?? "Não deu certo." });
    } catch { setMsg({ ok: false, t: "Sem conexão." }); } finally { setBusy(false); }
  };
  return (
    <div className="text-sm">
      {!mailOn && <p className="mb-3 rounded-md border border-gold/40 bg-panel-2 p-2 text-xs text-gold-soft">O envio de e-mail ainda não está ligado no servidor (faltam RESEND_API_KEY e MAIL_FROM na Railway). Você pode salvar as preferências, mas nada será enviado até isso ser configurado.</p>}
      <label className="mb-2 flex items-start gap-2"><input type="checkbox" className="mt-1" checked={daily} onChange={(e) => setDaily(e.target.checked)} /><span><b>Resumo diário às 8h</b> (Brasília): nota do Bitcoin Intelligence, pilares, preço e frente pós-quântica.</span></label>
      <label className="mb-3 flex items-start gap-2"><input type="checkbox" className="mt-1" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} /><span><b>Alerta urgente</b>: queda de 5% ou mais do Bitcoin em 24 horas, ou sinal grave na parte quântica (pico de manchetes ou notícia de ataque, por palavras-chave; pode dar falso alarme). No máximo um e-mail por tipo por dia.</span></label>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} className="btn btn-gold" onClick={() => call("/api/digest/prefs", { daily, urgent })}>Salvar</button>
        <button type="button" disabled={busy} className="btn btn-ghost" onClick={() => call("/api/digest/test", { kind: "daily" })}>Enviar resumo de teste</button>
        <button type="button" disabled={busy} className="btn btn-ghost" onClick={() => call("/api/digest/test", { kind: "urgent" })}>Enviar alerta de teste</button>
      </div>
      {msg && <p className={`mt-2 text-xs ${msg.ok ? "text-up" : "text-down"}`} role="status">{msg.t}</p>}
    </div>
  );
}
