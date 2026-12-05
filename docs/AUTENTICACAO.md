# Autenticação do Mercado CTRL+PLAY

## Provedor e cadastro

O Mercado CTRL+PLAY usa o **Supabase Auth** para cadastro e login por e-mail e senha. As rotas públicas `/`, `/login` e `/cadastro` apresentam o formulário oficial. A senha é enviada somente ao endpoint server-side do Supabase Auth; ela não é armazenada pelo frontend, pela tabela comercial `profiles` ou pela aplicação.

O cadastro é feito por `POST /api/auth/signup`. Quando a confirmação de e-mail está habilitada no projeto Supabase, a resposta informa que o link foi enviado. Depois de clicar no link recebido, o usuário pode voltar para `/email-confirmado` ou `/confirmacao-email`, telas front-end informativas que não solicitam código nem senha. O login é feito por `POST /api/auth/login` e só cria sessão quando o Supabase Auth aceita as credenciais e, quando exigido, o e-mail já foi confirmado.

No primeiro acesso autenticado, o servidor cria ou vincula o registro comercial em `profiles` com papel inicial `customer`. O vínculo por e-mail evita duplicar um perfil comercial existente quando a identidade de autenticação é migrada. Nenhum produto, pedido ou dado operacional é criado pelo cadastro.

## Sessão

- Cookie oficial da aplicação: `webdev_app_session`.
- Assinatura: JWT HS256 com `APP_SESSION_SECRET`, usado apenas como segredo da sessão da aplicação.
- Identidade no JWT: prefixo `supabase:<auth-user-id>`, nome e e-mail.
- Cookie: `httpOnly`, `Secure`, `SameSite=None`, `Path=/`, compatível com Preview HTTPS embutido.
- Supabase `service_role`: usado exclusivamente no servidor para chamar o Supabase Auth e a API administrativa; nunca é enviado ao navegador.
- Logout: procedure `auth.logout`, limpeza do cookie e invalidação da consulta `auth.me`.
- A sessão é consultada pelo servidor em `auth.me`; `localStorage` e `sessionStorage` não concedem acesso.

## Navegação e estados

Visitantes permanecem na tela pública e escolhem entre entrar e criar conta. Áreas protegidas encaminham para `/login`. A interface possui estados de carregamento, erro de credenciais, e-mail aguardando confirmação, sessão inválida, conta inativa e acesso não autorizado.

## Papéis server-side

`profiles` no Supabase continua sendo a fonte de verdade:

- `customer`: consulta seus pedidos, cria pedido, usa o pagamento temporário autorizado, gira seu token e consulta notificações.
- `employee`: opera a fila, confirma pagamento presencial, atualiza separação e valida retirada.
- `admin`: administra catálogo, estoque, pedidos, equipe, auditoria, configurações e também opera a fila.

Todos os papéis dependem de `profiles.is_active = true`. Os middlewares `customerProcedure`, `employeeProcedure` e `adminProcedure` bloqueiam chamadas incompatíveis antes do domínio. Manipular URL ou request não concede permissão.

## Arquivos principais

- `client/src/pages/AuthPage.tsx`: formulário de e-mail/senha, cadastro, loading, erros e confirmação pendente.
- `client/src/pages/EmailConfirmedPage.tsx`: confirmação visual sem entrada de código.
- `client/src/_core/hooks/useAuth.ts`: consulta e logout da sessão server-side.
- `client/src/App.tsx`: rotas de autenticação e guardas por papel.
- `server/supabaseAuth.ts`: endpoints server-side de signup/login usando Supabase Auth.
- `server/_core/sdk.ts`: assinatura e verificação da sessão da aplicação.
- `server/_core/context.ts`: montagem da identidade com perfil Supabase.
- `server/_core/trpc.ts`: middlewares de autorização.
