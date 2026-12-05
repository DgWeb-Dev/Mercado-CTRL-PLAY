# Banco e segurança do Mercado CTRL+PLAY

## Fonte de verdade

O domínio comercial usa o Supabase Postgres do projeto `dcucwvynaqdmpuejdtfa`. Produtos, categorias, estoque, perfis, pedidos, itens, pagamentos, tokens, retiradas, notificações, auditoria, configurações e devoluções são lidos e persistidos por `server/supabase.ts` através do backend.

A tabela legada `users` do starter é mantida apenas para compatibilidade da sessão da aplicação. A autenticação de e-mail e senha é feita pelo Supabase Auth, enquanto o papel nela não concede permissão de negócio. Toda autorização usa o registro correspondente em `profiles`.

## Acesso e RLS

As tabelas do domínio permanecem com RLS habilitado. O backend usa `SUPABASE_SERVICE_ROLE_KEY` somente no servidor para realizar as operações autorizadas; a chave não é injetada no bundle nem enviada ao navegador. O frontend fala com o backend por tRPC.

As RPCs transacionais do domínio são `SECURITY DEFINER`, mas a migração `0006_rpc_privilege_hardening.sql` removeu `EXECUTE` de `anon` e `authenticated`, mantendo a execução exclusiva em `service_role`. Isso reduz a superfície de acesso direto e concentra as regras de papel, locks e invariantes no backend/RPC.

## Integridade e isolamento

- `ensureBusinessProfile` associa a identidade Supabase por `manus_open_id` (identificador interno legado, com valor `supabase:<id>`) e cria cliente somente no primeiro acesso autenticado; quando possível, vincula um perfil existente pelo e-mail para evitar duplicação.
- Consultas do cliente filtram pedidos e notificações pelo `profileId` resolvido no servidor.
- Criação de pedido calcula snapshot, total, reserva de estoque, token e idempotência via RPC.
- Triggers, constraints, foreign keys e índices de relacionamento foram versionados nas migrações `0001` a `0007`.
- Operação e administração têm middlewares distintos; cliente, funcionário e administrador não podem chamar procedures de outra área fora das regras previstas.
- Auditoria registra criação, transições, pagamentos, tentativa de token, retirada, expiração, separação, ajustes e alterações administrativas.

## Estado comercial

A auditoria final deve confirmar novamente as contagens reais antes da entrega. Durante esta etapa não são criados produtos, preços, estoques, pedidos, pagamentos ou contas temporárias. O banco comercial permanece vazio, salvo dados reais preexistentes.

## Migrações relevantes

- `0001_market_core.sql`: tabelas, constraints e RLS base.
- `0003_market_transactions.sql`: RPCs transacionais, idempotência e locks.
- `0004_rpc_hardening.sql`: serialização, auditoria e grants.
- `0005_market_completion_foundation.sql`: pagamentos temporário/presencial, notificações, expiração, token perdido, separação e devoluções.
- `0006_rpc_privilege_hardening.sql`: privilégio exclusivo `service_role` para RPCs `SECURITY DEFINER`.
- `0007_foreign_key_indexes.sql`: índices de suporte às chaves estrangeiras.
