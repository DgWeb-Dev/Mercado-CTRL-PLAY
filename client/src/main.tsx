import { trpc } from "@/lib/trpc";
import { COOKIE_NAME } from "@shared/const";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { httpBatchLink, TRPCClientError } from "@trpc/client";
import { createRoot } from "react-dom/client";
import superjson from "superjson";
import App from "./App";
import "./index.css";

const queryClient = new QueryClient();

const logApiError = (error: unknown) => {
  if (error instanceof TRPCClientError) {
    console.error("[API Error]", error.message, error.data?.code ?? "unknown");
  } else {
    console.error("[API Error]", error);
  }
};

async function fetchApiResponse(input: RequestInfo | URL, init?: RequestInit) {
  const response = await globalThis.fetch(input, init);
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  if (contentType.includes("json")) return response;

  // Uma função/proxy pode devolver HTML em uma falha. O tRPC espera JSON;
  // normalize a resposta para evitar expor um erro bruto de JSON.parse.
  const message = response.status >= 500
    ? "O serviço está temporariamente indisponível. Tente novamente em instantes."
    : "Não foi possível concluir esta solicitação.";
  return new Response(JSON.stringify([{
    error: {
      json: {
        message,
        data: { code: "INTERNAL_SERVER_ERROR", httpStatus: response.status || 500 },
      },
    },
  }]), {
    status: response.status || 500,
    headers: { "content-type": "application/json" },
  });
}

queryClient.getQueryCache().subscribe(event => {
  if (event.type === "updated" && event.action.type === "error") logApiError(event.query.state.error);
});

queryClient.getMutationCache().subscribe(event => {
  if (event.type === "updated" && event.action.type === "error") logApiError(event.mutation.state.error);
});

const trpcClient = trpc.createClient({
  links: [
    httpBatchLink({
      url: "/api/trpc",
      transformer: superjson,
      headers() {
        // Fallback de Preview: o token de sessão continua sendo encaminhado apenas
        // como Bearer para o backend; sessionStorage não é considerado prova local.
        try {
          const raw = sessionStorage.getItem("manus-cookie");
          if (raw) {
            const prefix = `${COOKIE_NAME}=`;
            const pair = raw.split(";").find(s => s.trim().startsWith(prefix));
            const token = pair?.trim().slice(prefix.length);
            if (token) return { Authorization: `Bearer ${token}` };
          }
        } catch {
          // sessionStorage unavailable
        }
        return {};
      },
      fetch(input, init) {
        return fetchApiResponse(input, {
          ...(init ?? {}),
          credentials: "include",
        });
      },
    }),
  ],
});

createRoot(document.getElementById("root")!).render(
  <trpc.Provider client={trpcClient} queryClient={queryClient}>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </trpc.Provider>
);
