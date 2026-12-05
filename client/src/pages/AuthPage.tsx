import { AlertCircle, ArrowRight, CheckCircle2, Github, KeyRound, Loader2, MailCheck, ShieldCheck, ShoppingCart, UserPlus } from "lucide-react";
import { useLocation } from "wouter";
import { useAuth } from "@/_core/hooks/useAuth";
import { useEffect, useState } from "react";

export type AuthMode = "entry" | "login" | "signup";

type AuthPageProps = {
  mode?: AuthMode;
  notice?: string;
};

const destinationFor = (role?: string) =>
  role === "admin" ? "/administracao" : role === "employee" ? "/funcionario" : "/cliente";

export default function AuthPage({ mode = "entry", notice }: AuthPageProps) {
  const [, setLocation] = useLocation();
  const { user, loading, error } = useAuth();
  const [busy, setBusy] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [confirmationPending, setConfirmationPending] = useState(false);

  useEffect(() => {
    if (!loading && user?.profile?.is_active) setLocation(destinationFor(user.businessRole));
  }, [loading, setLocation, user]);

  const isSignup = mode === "signup";
  const submitAuth = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLoginError(null);
    setConfirmationPending(false);
    setBusy(true);
    try {
      const response = await fetch(isSignup ? "/api/auth/signup" : "/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ email, password, name: isSignup ? name : undefined }),
      });
      const result = await response.json() as { ok?: boolean; error?: string; needsEmailConfirmation?: boolean };
      if (!response.ok || !result.ok) throw new Error(result.error || "Não foi possível concluir o acesso.");
      if (result.needsEmailConfirmation) {
        setConfirmationPending(true);
        setBusy(false);
        return;
      }
      window.location.assign("/");
    } catch (caught) {
      setBusy(false);
      setLoginError(caught instanceof Error ? caught.message : "Não foi possível concluir o acesso.");
    }
  };

  if (loading || user?.profile?.is_active) {
    return <AuthLoading message={user ? "Abrindo sua área protegida…" : "Verificando sua sessão segura…"} />;
  }

  if (user && !user.profile.is_active) {
    return <InactiveAccount onLogin={() => setLocation("/login")} busy={busy} onHome={() => setLocation("/")} />;
  }

  return (
    <main className="min-h-screen overflow-hidden bg-[#f4f8fc] text-slate-950">
      <div className="mx-auto grid min-h-screen max-w-[1440px] lg:grid-cols-[minmax(0,1.1fr)_minmax(440px,0.9fr)]">
        <section className="relative flex flex-col justify-between overflow-hidden bg-[#082c52] px-6 py-7 text-white sm:px-10 lg:px-16 lg:py-10">
          <div className="absolute -right-28 top-20 h-80 w-80 rounded-full bg-[#0f5e98]/50 blur-3xl" />
          <div className="absolute -bottom-32 -left-28 h-96 w-96 rounded-full bg-[#f97316]/20 blur-3xl" />
          <div className="relative">
            <button onClick={() => setLocation("/")} className="inline-flex items-center gap-3 text-left" aria-label="Mercado CTRL+PLAY, início">
              <span className="grid h-12 w-12 place-items-center rounded-2xl bg-[#f97316] text-[#082c52] shadow-lg shadow-black/10">
                <ShoppingCart className="h-6 w-6" aria-hidden="true" />
              </span>
              <span>
                <strong className="block tracking-tight">MERCADO CTRL+PLAY</strong>
                <small className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#8dccf0]">compras e retirada</small>
              </span>
            </button>
          </div>

          <div className="relative max-w-2xl py-16 lg:py-0">
            <p className="inline-flex items-center gap-2 rounded-full border border-[#f8a15c]/35 bg-[#f97316]/10 px-3 py-1.5 text-xs font-bold text-[#ffc18f]">
              <ShieldCheck className="h-3.5 w-3.5" /> acesso protegido pelo Supabase
            </p>
            <h1 className="mt-7 max-w-2xl text-4xl font-black leading-[0.98] tracking-[-0.04em] sm:text-6xl lg:text-7xl">
              Sua compra começa com <span className="text-[#f97316]">controle.</span>
            </h1>
            <p className="mt-7 max-w-xl text-base leading-7 text-white/65 sm:text-lg">
              Entre ou crie sua conta para comprar pelo site, acompanhar a separação e retirar no estabelecimento com um token seguro validado pela nossa equipe.
            </p>
            <div className="mt-9 grid gap-3 sm:grid-cols-3">
              <Benefit icon={<KeyRound />} title="Sessão real" text="Cookie seguro e sessão validada no servidor." />
              <Benefit icon={<CheckCircle2 />} title="Perfil cliente" text="Primeiro acesso cria seu perfil de negócio." />
              <Benefit icon={<ShieldCheck />} title="Retirada segura" text="Token não libera a entrega sem pagamento." />
            </div>
          </div>

          <p className="relative text-xs font-semibold text-white/45">Mercado CTRL+PLAY · operação online sem fila</p>
        </section>

        <section className="flex items-center justify-center px-5 py-10 sm:px-10 lg:px-14">
          <div className="w-full max-w-md">
            <div className="mb-8 flex items-center justify-between gap-4">
              <div>
                <p className="text-xs font-black uppercase tracking-[0.2em] text-[#0f5e98]">acesso ao mercado</p>
                <p className="mt-2 text-sm font-semibold text-slate-500">{isSignup ? "Cadastre sua conta para começar." : "Entre para continuar sua compra."}</p>
              </div>
              <img src="/brand/cliente-lockup.png" alt="Mercado CTRL+PLAY · área do cliente" className="h-12 w-36 object-contain" />
            </div>

            <div className="rounded-[2rem] border border-[#d7e7f5] bg-white p-6 shadow-[0_24px_80px_rgba(8,44,82,0.12)] sm:p-8">
              <div className="flex items-center gap-3">
                <span className="grid h-12 w-12 place-items-center rounded-2xl bg-[#fff4e9] text-[#c2410c]"><UserPlus className="h-5 w-5" /></span>
                <div><h2 className="text-2xl font-black tracking-tight text-[#082c52]">{isSignup ? "Criar minha conta" : "Entrar com segurança"}</h2><p className="mt-1 text-sm text-slate-500">{isSignup ? "Cadastre-se diretamente no banco seguro do mercado." : "Entre com o e-mail e a senha da sua conta."}</p></div>
              </div>

              {notice && <div className="mt-6 flex items-start gap-3 rounded-2xl border border-[#b8d8ec] bg-[#eaf3fb] p-4 text-sm font-semibold leading-5 text-[#174b78]"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#0f5e98]" />{notice}</div>}
              {error && <Feedback tone="error" text="A sessão anterior não pôde ser validada. Entre novamente para continuar." />}
              {loginError && <Feedback tone="error" text={loginError} />}
              {confirmationPending && <div className="mt-5 flex items-start gap-3 rounded-2xl border border-[#b8d8ec] bg-[#eaf3fb] p-4 text-sm font-semibold leading-5 text-[#174b78]"><MailCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#0f5e98]" /><span>Conta criada. Confirme o e-mail pelo link enviado pelo Supabase e depois entre por esta tela.</span></div>}

              <form onSubmit={submitAuth} className="mt-7 space-y-4">
                {isSignup && <label className="block text-left"><span className="mb-1.5 block text-xs font-bold text-[#082c52]">Nome</span><input value={name} onChange={event => setName(event.target.value)} autoComplete="name" maxLength={120} className="w-full rounded-xl border border-[#d7e7f5] px-4 py-3 text-sm outline-none focus:border-[#0f5e98] focus:ring-2 focus:ring-[#0f5e98]/15" placeholder="Como devemos chamar você?" /></label>}
                <label className="block text-left"><span className="mb-1.5 block text-xs font-bold text-[#082c52]">E-mail</span><input value={email} onChange={event => setEmail(event.target.value)} type="email" required autoComplete="email" className="w-full rounded-xl border border-[#d7e7f5] px-4 py-3 text-sm outline-none focus:border-[#0f5e98] focus:ring-2 focus:ring-[#0f5e98]/15" placeholder="voce@exemplo.com" /></label>
                <label className="block text-left"><span className="mb-1.5 block text-xs font-bold text-[#082c52]">Senha</span><input value={password} onChange={event => setPassword(event.target.value)} type="password" required minLength={6} maxLength={128} autoComplete={isSignup ? "new-password" : "current-password"} className="w-full rounded-xl border border-[#d7e7f5] px-4 py-3 text-sm outline-none focus:border-[#0f5e98] focus:ring-2 focus:ring-[#0f5e98]/15" placeholder="Mínimo de 6 caracteres" /></label>
                <button type="submit" disabled={busy} className="flex w-full items-center justify-center gap-3 rounded-xl bg-[#f97316] px-5 py-4 text-sm font-black text-white shadow-lg shadow-[#f97316]/20 transition hover:bg-[#c2410c] disabled:cursor-wait disabled:opacity-60">
                  {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : isSignup ? <UserPlus className="h-5 w-5" /> : <ArrowRight className="h-5 w-5" />}
                  {busy ? "Validando acesso…" : isSignup ? "Criar conta" : "Entrar"}
                </button>
              </form>

              <div className="mt-6 grid gap-3 border-t border-slate-100 pt-6 text-xs leading-5 text-slate-500">
                <p><strong className="text-[#082c52]">Primeiro acesso:</strong> o sistema cria automaticamente seu perfil de cliente no Supabase depois da confirmação do e-mail.</p>
                <p><strong className="text-[#082c52]">Já tem conta:</strong> entre com o mesmo e-mail e a senha cadastrada para acessar sua área.</p>
                <p><strong className="text-[#082c52]">Segurança:</strong> a senha é validada e armazenada pelo Supabase Auth; o Mercado CTRL+PLAY não expõe a chave administrativa no navegador.</p>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-center gap-2 text-xs font-bold text-slate-400">
              <button onClick={() => setLocation("/login")} className={`rounded-full px-3 py-1.5 transition ${mode === "login" || mode === "entry" ? "bg-[#082c52] text-white" : "hover:bg-white hover:text-[#082c52]"}`}>Já tenho conta</button>
              <span aria-hidden="true">·</span>
              <button onClick={() => setLocation("/cadastro")} className={`rounded-full px-3 py-1.5 transition ${isSignup ? "bg-[#082c52] text-white" : "hover:bg-white hover:text-[#082c52]"}`}>Quero criar conta</button>
            </div>
            <p className="mt-8 flex flex-wrap items-center justify-center gap-1.5 text-xs text-slate-400">
              <span>Feito por</span>
              <span className="font-black text-[#082c52]">Diego G.</span>
              <span aria-hidden="true">·</span>
              <a href="https://github.com/DgWeb-Dev" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-black text-[#0f5e98] transition hover:text-[#f97316]">
                <span>DgWebDev</span><Github className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}

function Benefit({ icon, title, text }: { icon: React.ReactNode; title: string; text: string }) {
  return <div className="rounded-2xl border border-white/10 bg-white/[0.06] p-4"><span className="text-[#f8a15c]">{icon}</span><p className="mt-3 text-sm font-black">{title}</p><p className="mt-1 text-xs leading-5 text-white/50">{text}</p></div>;
}

function Feedback({ tone, text }: { tone: "error"; text: string }) {
  return <div role="alert" className="mt-5 flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm font-semibold leading-5 text-red-800"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{text}</div>;
}

function AuthLoading({ message }: { message: string }) {
  return <main className="grid min-h-screen place-items-center bg-[#f4f8fc] px-6"><div className="text-center"><img src="/brand/mercado-ctrl-play-transparent.png" alt="Mercado CTRL+PLAY" className="mx-auto h-20 w-40 object-contain" /><Loader2 className="mx-auto mt-7 h-6 w-6 animate-spin text-[#f97316]" /><p className="mt-4 text-sm font-bold text-[#0f5e98]">{message}</p></div></main>;
}

function InactiveAccount({ onLogin, busy, onHome }: { onLogin: () => void; busy: boolean; onHome: () => void }) {
  return <main className="grid min-h-screen place-items-center bg-[#f4f8fc] px-6"><div className="w-full max-w-md rounded-3xl border border-amber-200 bg-white p-8 text-center shadow-[0_24px_80px_rgba(8,44,82,0.1)]"><img src="/brand/mercado-ctrl-play-transparent.png" alt="Mercado CTRL+PLAY" className="mx-auto h-16 w-32 object-contain" /><AlertCircle className="mx-auto mt-7 h-10 w-10 text-amber-600" /><h1 className="mt-5 text-2xl font-black text-[#082c52]">Conta temporariamente bloqueada</h1><p className="mt-3 text-sm leading-6 text-slate-500">Seu perfil está inativo no Supabase. Um administrador precisa reativá-lo antes que você possa operar o mercado.</p><div className="mt-6 flex flex-col gap-3"><button onClick={onLogin} disabled={busy} className="rounded-xl bg-[#082c52] px-4 py-3 text-sm font-bold text-white disabled:opacity-60">Entrar novamente</button><button onClick={onHome} className="rounded-xl border border-[#d7e7f5] px-4 py-3 text-sm font-bold text-[#0f5e98]">Voltar ao início</button></div></div></main>;
}
