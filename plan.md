# Mercado CTRL PLAY — plano de implementação

## Escopo do produto

O Mercado CTRL PLAY é uma operação de mercado online sem atendimento presencial direto. O cliente compra pelo site, escolhe pagar pelo app ou no momento da retirada, acompanha o pedido e recebe um token de compra. Para retirar no estabelecimento, o sistema gera um token de retirada criptograficamente assinado, apresentado pelo cliente e validado por um funcionário. A plataforma possui três experiências separadas: área do cliente, área operacional do funcionário e painel administrativo.

## Arquitetura técnica

- Frontend: React + TypeScript + Vite, com rotas por perfil e componentes reutilizáveis do starter.
- Backend: Express + tRPC, preservando a autenticação Manus OAuth do starter e transformando a identidade OAuth em um usuário de negócio com papel `customer`, `employee` ou `admin`.
- Banco de dados: Supabase Postgres como fonte de verdade do domínio. O acesso da aplicação será somente pelo servidor, usando `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` protegidos; a chave de serviço nunca chega ao navegador.
- Segurança: tokens de retirada com assinatura HMAC, uso único, validade curta configurável, auditoria de tentativas de validação, separação de permissões por papel e idempotência nas transições de pedido. A autorização do domínio usa exclusivamente o papel ativo em `profiles` no Supabase; `users` legado do starter não concede acesso.
- Persistência: produtos, categorias, estoque, usuários, endereços, pedidos, itens, pagamentos, tokens, retiradas, funcionários e auditoria.
- Evolução: a fundação navegável, o vertical slice cliente → pedido → funcionário valida retirada e a camada operacional ampliada estão implementados com RPCs transacionais para reserva, idempotência, retirada, pagamentos temporários/presenciais, notificações internas, expiração, token perdido, separação e ajustes. A expansão restante cobre integrações externas e políticas definitivas.

## Modelo de negócio inicial

1. Cliente acessa a loja, consulta produtos e monta o carrinho.
2. Cliente confirma dados e escolhe `pay_in_app` ou `pay_at_pickup`.
3. Pedido é criado com status rastreável e um token de compra legível, sem expor dados sensíveis.
4. Para retirada, o servidor gera um token assinado e de uso único associado ao pedido.
5. Funcionário informa ou escaneia o token; o servidor valida assinatura, expiração, pedido, pagamento e status.
6. Em caso válido, a retirada é confirmada, o token é consumido e a ação entra na auditoria.
7. Administrador acompanha pedidos, catálogo, estoque, funcionários, pagamentos, segurança e indicadores.

## Identidade visual oficial

A identidade adotada é a do logo enviado pelo usuário: azul profundo e azul médio para confiança, operação e navegação; laranja para ação, confirmação visual e pontos de atenção; branco e cinzas azulados como base de leitura. O verde não é usado como cor proprietária.

- **Landing/login:** logo oficial e variante `cliente-lockup.png`, fundo branco/azul muito claro, CTA laranja e navegação azul profundo.
- **Área do cliente:** variante `cliente-lockup.png`, experiência clara e comercial, com token e confirmação em azul/laranja.
- **Área do funcionário:** variante `operacao-lockup.png`, sidebar operacional azul profundo, alto contraste e CTA laranja para validar retirada.
- **Painel administrativo:** variante `admin-lockup.png`, base branca institucional, navegação azul e indicadores com acentos laranja.
- **Estados críticos:** token, expiração, sucesso, bloqueio e pagamento pendente aparecem com textos explícitos, bordas e cores consistentes; nunca dependem apenas de cor.
- **Tipografia:** Inter/system para interface e fonte monoespaciada para tokens, IDs e códigos operacionais.

### Atualização da experiência de entrada e interação

A rota `/` é a primeira tela de autenticação para visitantes, com rotas explícitas `/login` e `/cadastro`. Entrar e criar conta usam Manus OAuth real; o primeiro login cria o perfil `customer` no Supabase e não existe formulário de senha local. A tela comunica que recuperação de acesso pertence ao provedor Manus, mostra loading/erro/conta inativa e exibe o crédito “Feito por Diego G. · DgWebDev” com link para `https://github.com/DgWeb-Dev`.

O movimento visual é discreto e funcional: cada rota entra com fade/elevação curta, a logo pulsa nos estados de carregamento e o carrinho usa um botão flutuante com contador e gaveta lateral. A preferência `prefers-reduced-motion` desativa as animações. O carrinho continua em memória no frontend, enquanto total, pedido, reserva e pagamentos continuam confirmados no servidor.

## Estrutura de pastas

- `client/src/pages/store`: vitrine, carrinho, checkout, pedidos e conta do cliente.
- `client/src/pages/employee`: fila de separação/retirada e validação de token.
- `client/src/pages/admin`: visão geral, catálogo, estoque, pedidos, usuários, auditoria e configurações.
- `client/src/components`: shell, navegação por perfil, cartões de status, token seguro, tabelas e feedback.
- `server`: routers tRPC, autorização, pedidos, tokens e consultas.
- `server/_core`: infraestrutura existente de sessão, OAuth, tRPC e servidor.
- `drizzle`: somente compatibilidade do starter; o domínio será persistido no Supabase via camada de acesso server-side.
- `supabase/migrations`: migrações SQL versionadas do domínio.
- `shared`: tipos e contratos compartilhados.

## Fases

### Fase 1 — fundação e fluxo principal

Modelo Supabase, camada server-side Supabase, autorização por papel, shell visual, loja inicial, checkout controlado, pedido do cliente, fila do funcionário e validação de retirada.

### Fase 2 — operação real

Catálogo e estoque no admin, preparação/separação, pagamento temporário e presencial, notificações internas e configurações operacionais persistidas estão implementados. Permanecem para a operação comercial: provedor de pagamento real, canais externos, regras definitivas de horário/janela, impressão/QR, relatórios e dados reais.

### Fase 3 — endurecimento

Testes adicionais de segurança e concorrência, idempotência completa no runner, rate limit, recuperação operacional, observabilidade, backups, auditoria autenticada e publicação autorizada.
