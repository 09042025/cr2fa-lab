export async function register() {
  // Só no servidor Node (o banco SQLite não existe no runtime edge).
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { ensureAdmin } = await import("./lib/bootstrap");
    try {
      ensureAdmin();
    } catch (e) {
      console.error("[admin] Falha ao garantir o administrador:", e);
    }
    try {
      const { startReminderJob } = await import("./lib/reminders");
      startReminderJob();
    } catch (e) {
      console.error("[lembrete] Falha ao iniciar os lembretes:", e);
    }
    try {
      const { startAttentionJob } = await import("./lib/attention-alerts");
      startAttentionJob();
    } catch (e) {
      console.error("[atenção] Falha ao iniciar os alertas de atenção:", e);
    }
    try {
      const { startDigestJob } = await import("./lib/digest");
      startDigestJob();
    } catch (e) {
      console.error("[resumo] Falha ao iniciar o resumo diário e os alertas:", e);
    }
    try {
      const { startAgendaMailJob } = await import("./lib/agenda");
      startAgendaMailJob();
    } catch (e) {
      console.error("[agenda] Falha ao iniciar os avisos da agenda:", e);
    }
  }
}
