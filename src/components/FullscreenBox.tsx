"use client";
import { useEffect, useState, type ReactNode } from "react";

/** Envolve um gráfico e dá o botão "Tela cheia". Usa uma camada que cobre a tela (funciona também no iPhone, que não tem a API de tela cheia para divs). Esc ou "Fechar" volta. */
export default function FullscreenBox({ children }: { children: ReactNode | ((full: boolean) => ReactNode) }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!on) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") setOn(false); };
    window.addEventListener("keydown", k);
    return () => { document.body.style.overflow = prev; window.removeEventListener("keydown", k); };
  }, [on]);
  return (
    <div className={on ? "fixed inset-0 z-[100] overflow-auto bg-black p-3 sm:p-6" : "relative"}>
      <div className={on ? "mx-auto max-w-6xl" : ""}>
        <div className="mb-1 flex justify-end">
          <button type="button" onClick={() => setOn(!on)} className="rounded-md border border-line px-2 py-1 text-[11px] text-muted hover:text-white">{on ? "✕ Fechar tela cheia" : "⛶ Tela cheia"}</button>
        </div>
        {typeof children === "function" ? children(on) : children}
      </div>
    </div>
  );
}
