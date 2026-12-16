import { z } from "zod";
import { getUser } from "@/lib/auth";
import { fail, json, sameOrigin } from "@/lib/http";
import { setPrefs } from "@/lib/digest";

const Body = z.object({ daily: z.boolean(), urgent: z.boolean() });

/** Liga ou desliga o resumo diário e o alerta urgente por e-mail (Premium). */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return fail("Origem inválida.", 403);
  const user = await getUser();
  if (!user) return fail("Faça login.", 401);
  if (user.plan !== "pro") return fail("Recurso do plano Premium.", 403);
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("Dados inválidos.", 400);
  setPrefs(user.id, parsed.data);
  return json({ message: "Preferências salvas." });
}
