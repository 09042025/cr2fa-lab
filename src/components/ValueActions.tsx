"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/** Aporte, resgate e ajuste do valor de uma posição sem quantidade (Tesouro, CDB, reserva). */
export function ValueActions({ id, current }: { id: number; current: number }) {
  const router = useRouter();
  const [mode, setMode] = useState<"deposit" | "withdraw" | "setvalue" | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const raw = String(new FormData(e.currentTarget).get("value") ?? "").trim();
    // aceita 1.234,56 e 1234.56
    const value = Number(raw.includes(",") ? raw.replace(/\./g, "").replace(",", ".") : raw);
    if (!Number.isFinite(value)) return setError("Digite um valor válido.");
    const res = await fetch("/api/portfolio", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, action: mode, value }) });
    if (!res.ok) return setError((await res.json().catch(() => ({}))).error || "Erro ao salvar.");
    setMode(null);
    router.refresh();
  }
  return (
    <div className="text-right">
      <div className="flex justify-end gap-3 text-xs">
        <button className="text-up underline" onClick={() => setMode(mode === "deposit" ? null : "deposit")}>aporte</button>
        <button className="text-down underline" onClick={() => setMode(mode === "withdraw" ? null : "withdraw")}>resgate</button>
        <button className="text-muted underline" onClick={() => setMode(mode === "setvalue" ? null : "setvalue")}>ajustar</button>
      </div>
      {mode && (
        <form onSubmit={submit} className="mt-2 flex flex-wrap items-end justify-end gap-2">
          <input name="value" required autoFocus inputMode="decimal" className="input w-40" placeholder={mode === "setvalue" ? "Novo valor total (R$)" : mode === "deposit" ? "Valor do aporte (R$)" : "Valor do resgate (R$)"} defaultValue={mode === "setvalue" ? String(current).replace(".", ",") : ""} />
          <button className="btn btn-gold">OK</button>
          {error && <p role="alert" className="w-full text-xs text-down">{error}</p>}
        </form>
      )}
    </div>
  );
}
