"use client";

import { useState } from "react";

export function CopyPrompt({ text }: { text: string }) {
  const [msg, setMsg] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setMsg("Prompt copiado!");
    } catch {
      // Safari antigo / sem permissão: seleciona o texto para copiar na mão.
      const el = document.getElementById("ecci-prompt");
      if (el) { const r = document.createRange(); r.selectNodeContents(el); const s = window.getSelection(); s?.removeAllRanges(); s?.addRange(r); }
      setMsg("Texto selecionado: use Copiar do menu do celular.");
    }
    setTimeout(() => setMsg(""), 4000);
  }
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button className="btn btn-gold" onClick={copy}>Copiar prompt completo</button>
      {msg && <span role="status" className="text-sm text-gold-soft">{msg}</span>}
    </div>
  );
}
