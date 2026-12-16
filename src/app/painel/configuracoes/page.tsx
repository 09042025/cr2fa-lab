import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { PageTitle } from "@/components/ui";
import { DeleteAccountForm, PasswordForm, ProfileForm } from "@/components/AccountForms";
import { LogoutButton } from "@/components/LogoutButton";
import { date } from "@/lib/format";
import { getMember, MAX_BIO } from "@/lib/feed";
import { CommunityProfileForm } from "@/components/FeedClient";
import { FaceIdSettings } from "@/components/FaceId";
import { listPasskeys } from "@/lib/passkey";
import { DigestSettings } from "@/components/DigestSettings";
import { getPrefs } from "@/lib/digest";
import { mailEnabled } from "@/lib/mail";

export const dynamic = "force-dynamic";
export const metadata = { title: "Configurações" };

export default async function SettingsPage() {
  const user = await requireUser();
  const me = getMember(user.id);
  return (
    <div className="max-w-2xl">
      <PageTitle title="Configurações" subtitle="Gerencie seu perfil, sua senha e seu plano." />

      <section className="card mb-6 p-5">
        <h2 className="mb-4 font-semibold">Perfil</h2>
        <ProfileForm name={user.name} email={user.email} />
      </section>

      {(
        <section className="card mb-6 p-5">
          <h2 className="mb-1 font-semibold">Perfil da comunidade</h2>
          <p className="mb-4 text-sm text-muted">Capa, foto e bio curta que os outros membros veem no chat, no feed e no seu perfil. <Link href={`/painel/feed/membro/${user.id}`} className="text-gold-soft underline">Ver meu perfil</Link></p>
          <CommunityProfileForm name={user.name} avatarId={me?.avatarId ?? null} bannerId={me?.bannerId ?? null} handle={me?.handle ?? ""} bio={me?.bio ?? ""} location={me?.location ?? ""} website={me?.website ?? ""} max={MAX_BIO} />
        </section>
      )}

      <section className="card mb-6 p-5">
        <h2 className="mb-3 font-semibold">Face ID</h2>
        <FaceIdSettings keys={listPasskeys(user.id).map((k) => ({ id: k.id, name: k.name }))} />
      </section>

      {user.plan === "pro" && (
        <section className="card mb-6 p-5">
          <h2 className="mb-1 font-semibold">Avisos por e-mail</h2>
          <p className="mb-3 text-sm text-muted">Enviados para {user.email}. Informativos, não são recomendação de investimento.</p>
          <DigestSettings daily={getPrefs(user).daily} urgent={getPrefs(user).urgent} mailOn={mailEnabled()} />
        </section>
      )}

      <section className="card mb-6 p-5">
        <h2 className="mb-4 font-semibold">Alterar senha</h2>
        <PasswordForm />
      </section>

      <section className="card mb-6 p-5">
        <h2 className="mb-2 font-semibold">Plano</h2>
        <p className="text-sm text-muted">
          Plano atual: <span className={user.plan === "pro" ? "font-semibold text-gold-soft" : ""}>{user.plan === "pro" ? "Premium" : "Grátis"}</span>
          {user.role === "admin" ? " · acesso total (administrador)" : null}
          {user.plan === "pro" && user.role !== "admin" && user.planExpiresAt ? ` · ${user.onTrial ? "teste grátis até" : "ativo até"} ${date(user.planExpiresAt)}` : null}
        </p>
        <Link href="/planos" className="btn btn-ghost mt-4">Planos e pagamento</Link>
      </section>

      {user.role === "admin" && (
        <section className="card mb-6 p-5">
          <h2 className="mb-2 font-semibold">Administração</h2>
          <p className="mb-4 text-sm text-muted">Usuários, planos e pedidos.</p>
          <Link href="/painel/admin" className="btn btn-ghost">Abrir Administração</Link>
        </section>
      )}

      <section className="card mb-6 p-5">
        <h2 className="mb-2 font-semibold">Privacidade</h2>
        <p className="mb-4 text-sm text-muted">Como tratamos os seus dados e como excluir a sua conta.</p>
        <Link href="/privacidade" className="btn btn-ghost">Política de privacidade</Link>
      </section>

      <section className="card mb-6 p-5">
        <h2 className="mb-4 font-semibold">Sessão</h2>
        <div className="sm:max-w-xs"><LogoutButton /></div>
      </section>

      {user.role !== "admin" && (
        <section className="card mb-6 p-5">
          <h2 className="mb-2 font-semibold">Excluir minha conta</h2>
          <p className="mb-4 text-sm text-muted">Apaga sua conta e tudo ligado a ela (publicações, mensagens, portfólio). Não dá para desfazer. Se você assina o Premium, cancele a assinatura antes.</p>
          <DeleteAccountForm />
        </section>
      )}
    </div>
  );
}
