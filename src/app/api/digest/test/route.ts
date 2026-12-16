import { z } from "zod";
import { getUser } from "@/lib/auth";
import { fail, json, sameOrigin } from "@/lib/http";
import { mailEnabled } from "@/lib/mail";
import { sendTest } from "@/lib/digest";

const Body = z.object({ kind: z.enum(["daily", "urgent"]) });

/** Envia agora um e-mail de teste (resumo ou alerta) para o próprio usuário. */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return fail("Origem inválida.", 403);
  const user = await getUser();
  if (!user) return fail("Faça login.", 401);
  if (user.plan !== "pro") return fail("Recurso do plano Premium.", 403);
  if (!mailEnabled()) return fail("O envio de e-mail não está configurado no servidor (RESEND_API_KEY e MAIL_FROM no Railway).", 503);
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("Dados inválidos.", 400);
  try {
    const r = await sendTest(user, parsed.data.kind);
    return json({ message: `E-mail de teste enviado para ${user.email}.${parsed.data.kind === "urgent" && !r.real ? " Não há nenhum evento grave agora, então ele traz um exemplo marcado como teste." : ""} Se não chegar, confira o spam.` });
  } catch (e) {
    return fail(`Falha ao enviar: ${e instanceof Error ? e.message : "erro desconhecido"}`, 502);
  }
}
