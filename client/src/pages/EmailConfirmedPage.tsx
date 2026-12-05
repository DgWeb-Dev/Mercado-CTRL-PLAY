import { ArrowRight, CheckCircle2, ShoppingCart } from "lucide-react";
import { useLocation } from "wouter";

export default function EmailConfirmedPage() {
  const [, setLocation] = useLocation();

  return (
    <main className="grid min-h-screen place-items-center bg-[#f4f8fc] px-6 py-10 text-slate-950">
      <section className="w-full max-w-lg rounded-[2rem] border border-[#d7e7f5] bg-white p-8 text-center shadow-[0_24px_80px_rgba(8,44,82,0.12)] sm:p-10">
        <button onClick={() => setLocation("/")} className="mx-auto inline-flex items-center gap-3 text-left" aria-label="Voltar para o Mercado CTRL+PLAY">
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-[#f97316] text-[#082c52] shadow-sm">
            <ShoppingCart className="h-6 w-6" aria-hidden="true" />
          </span>
          <span className="text-sm font-black tracking-tight text-[#082c52]">MERCADO CTRL+PLAY</span>
        </button>

        <div className="mx-auto mt-10 grid h-20 w-20 place-items-center rounded-3xl bg-[#eaf3fb] text-[#0f5e98]">
          <CheckCircle2 className="h-10 w-10" aria-hidden="true" />
        </div>
        <p className="mt-7 text-xs font-black uppercase tracking-[0.2em] text-[#0f5e98]">confirmação concluída</p>
        <h1 className="mt-3 text-3xl font-black tracking-tight text-[#082c52]">E-mail confirmado</h1>
        <p className="mx-auto mt-4 max-w-md text-sm leading-6 text-slate-500">
          Seu e-mail foi confirmado pelo provedor. Agora você pode entrar com sua conta e continuar no Mercado CTRL+PLAY.
        </p>

        <button onClick={() => setLocation("/login")} className="mt-8 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#f97316] px-5 py-4 text-sm font-black text-white shadow-lg shadow-[#f97316]/20 transition hover:bg-[#c2410c]">
          Entrar no Mercado CTRL+PLAY
          <ArrowRight className="h-5 w-5" aria-hidden="true" />
        </button>
        <button onClick={() => setLocation("/cadastro")} className="mt-3 w-full rounded-xl border border-[#d7e7f5] px-5 py-3.5 text-sm font-bold text-[#0f5e98] transition hover:bg-[#f4f8fc]">
          Voltar para criar conta
        </button>
        <p className="mt-7 text-xs leading-5 text-slate-400">A confirmação é feita pelo provedor de autenticação. Esta tela apenas informa o resultado e não solicita senha ou código.</p>
      </section>
    </main>
  );
}
