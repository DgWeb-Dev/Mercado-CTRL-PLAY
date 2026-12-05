import { AlertCircle, ArrowLeft, Loader2, LogIn, ShieldAlert } from "lucide-react";
import { useEffect } from "react";
import { Route, Switch, useLocation } from "wouter";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
import AuthPage from "./pages/AuthPage";
import NotFound from "./pages/NotFound";
import Home from "./pages/Home";
import CustomerPortal from "./pages/CustomerPortal";
import EmployeePortal from "./pages/EmployeePortal";
import AdminPortal from "./pages/AdminPortal";
import EmailConfirmedPage from "./pages/EmailConfirmedPage";
import { useAuth } from "@/_core/hooks/useAuth";
import { startLogin } from "./const";

type ProtectedRole = "customer" | "employee" | "admin";

function roleAllows(role: ProtectedRole, businessRole?: string) {
  if (role === "employee") return businessRole === "employee" || businessRole === "admin";
  return businessRole === role;
}

function destinationFor(role?: string) {
  return role === "admin" ? "/administracao" : role === "employee" ? "/funcionario" : "/cliente";
}

function ProtectedRoute({ role, children }: { role: ProtectedRole; children: React.ReactNode }) {
  const { user, loading, error } = useAuth();
  const [location, setLocation] = useLocation();

  useEffect(() => {
    if (loading || user) return;
    if (location.startsWith("/login") || location.startsWith("/cadastro")) return;
    const next = `${window.location.pathname}${window.location.search}`;
    setLocation(`/login?next=${encodeURIComponent(next)}`);
  }, [loading, location, setLocation, user]);

  if (loading) return <RouteLoading message="Verificando sua sessão segura…" />;
  if (!user) return <RouteLoading message={error ? "Sessão inválida. Abrindo o acesso seguro…" : "Abrindo o acesso seguro…"} />;
  if (!user.profile.is_active) return <AccessDenied title="Conta inativa" text="Seu perfil está inativo no Supabase. Um administrador precisa reativá-lo antes de qualquer operação." />;
  if (!roleAllows(role, user.businessRole)) {
    return <AccessDenied title="Área não autorizada" text={`Sua conta possui o papel ${user.businessRole}, portanto esta área não está disponível para você.`} actionLabel="Abrir minha área" onAction={() => setLocation(destinationFor(user.businessRole))} />;
  }
  return <>{children}</>;
}

function RouteLoading({ message }: { message: string }) {
  return <main className="grid min-h-screen place-items-center bg-[#f4f8fc] px-6"><div className="text-center"><img src="/brand/mercado-ctrl-play-transparent.png" alt="Mercado CTRL+PLAY" className="mx-auto h-20 w-40 object-contain" /><Loader2 className="mx-auto mt-7 h-6 w-6 animate-spin text-[#f97316]" /><p className="mt-4 text-sm font-bold text-[#0f5e98]">{message}</p></div></main>;
}

function AccessDenied({ title, text, actionLabel = "Ir para o início", onAction }: { title: string; text: string; actionLabel?: string; onAction?: () => void }) {
  const [, setLocation] = useLocation();
  return <main className="grid min-h-screen place-items-center bg-[#f4f8fc] px-6"><div className="w-full max-w-lg rounded-3xl border border-amber-200 bg-white p-8 text-center shadow-[0_24px_80px_rgba(8,44,82,0.1)]"><div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-amber-50 text-amber-600"><ShieldAlert className="h-7 w-7" /></div><h1 className="mt-6 text-2xl font-black text-[#082c52]">{title}</h1><p className="mt-3 text-sm leading-6 text-slate-500">{text}</p><div className="mt-7 flex flex-col gap-3 sm:flex-row sm:justify-center"><button onClick={onAction ?? (() => setLocation("/"))} className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#082c52] px-4 py-3 text-sm font-bold text-white"><ArrowLeft className="h-4 w-4" />{actionLabel}</button><button onClick={() => { try { startLogin(); } catch { setLocation("/login"); } }} className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#d7e7f5] px-4 py-3 text-sm font-bold text-[#0f5e98]"><LogIn className="h-4 w-4" />Trocar de conta</button></div></div></main>;
}

function Router() {
  const [location] = useLocation();
  return <div key={location} className="route-transition min-h-screen">
    <Switch>
    <Route path="/" component={Home} />
    <Route path="/login" component={() => <AuthPage mode="login" notice="Faça login para entrar em uma área protegida do Mercado CTRL+PLAY." />} />
    <Route path="/cadastro" component={() => <AuthPage mode="signup" notice="Seu primeiro acesso cria um perfil de cliente real no Supabase após a autenticação." />} />
    <Route path="/email-confirmado" component={EmailConfirmedPage} />
    <Route path="/confirmacao-email" component={EmailConfirmedPage} />
    <Route path="/cliente" component={() => <ProtectedRoute role="customer"><CustomerPortal /></ProtectedRoute>} />
    <Route path="/cliente/pedidos" component={() => <ProtectedRoute role="customer"><CustomerPortal ordersOnly /></ProtectedRoute>} />
    <Route path="/funcionario" component={() => <ProtectedRoute role="employee"><EmployeePortal /></ProtectedRoute>} />
    <Route path="/administracao" component={() => <ProtectedRoute role="admin"><AdminPortal /></ProtectedRoute>} />
    <Route path="/administracao/produtos" component={() => <ProtectedRoute role="admin"><AdminPortal section="products" /></ProtectedRoute>} />
    <Route path="/administracao/pedidos" component={() => <ProtectedRoute role="admin"><AdminPortal section="orders" /></ProtectedRoute>} />
    <Route path="/administracao/equipe" component={() => <ProtectedRoute role="admin"><AdminPortal section="people" /></ProtectedRoute>} />
    <Route path="/administracao/auditoria" component={() => <ProtectedRoute role="admin"><AdminPortal section="audit" /></ProtectedRoute>} />
    <Route path="/administracao/configuracoes" component={() => <ProtectedRoute role="admin"><AdminPortal section="settings" /></ProtectedRoute>} />
    <Route path="/404" component={NotFound} />
      <Route component={NotFound} />
    </Switch>
  </div>;
}

export default function App() {
  return <ErrorBoundary><ThemeProvider defaultTheme="light"><TooltipProvider><Toaster /><Router /></TooltipProvider></ThemeProvider></ErrorBoundary>;
}
