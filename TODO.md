# Mercado CTRL PLAY — entregas e critérios de conclusão

## Etapa 01 — Auditoria completa

- [x] Estrutura, dependências, páginas, rotas, autenticação, integração Supabase, assets e identidade visual revisados.
- [x] Projeto inicia, `pnpm check`, `pnpm test`, `pnpm build`, health check e manifesto de rotas validados.
- [x] Auditoria técnica registrada em `AUDIT-2026-12-05.md`.
- [x] Riscos de transação, concorrência, estoque, idempotência, autorização e auditoria tratados com RPCs, locks, constraints e grants versionados; ensaios revertidos não deixaram dados comerciais.

## Etapa 02 — Identidade visual e responsividade

- [x] Logo oficial aplicada sem substituição por marca inventada; variantes cliente, operação e administração presentes.
- [x] Paleta azul oficial, laranja de ação, branco e neutros azulados aplicada sem verde como cor principal.
- [x] Auditoria visual pública executada em celular, tablet e desktop; home sem cortes evidentes e com layout responsivo.
- [x] A entrada pública de login/cadastro usa a marca oficial, loaders com logo, transição de rota e crédito visual do autor com link externo fornecido.
- [ ] Auditoria visual das áreas autenticadas depende de uma sessão real autorizada; nenhuma conta fictícia foi criada para forçar essa validação.

## Etapa 03 — Estrutura visual e navegação

- [x] Rotas principais, shells por papel, estados vazios, loading, erro e sucesso existem para cliente, funcionário e administração.
- [x] Navegação administrativa inclui dashboard, produtos/estoque, pedidos, equipe/perfis, auditoria e configurações.
- [x] Controles principais foram ligados a queries/mutations reais ou exibem estado explícito de indisponibilidade; não há gateway externo fingido como integrado.
- [x] `/manus-routes.json` lista as rotas de produto e responde como JSON, separado das APIs e assets.

## Etapa 04 — Autenticação e permissões

- [x] Supabase Auth real por e-mail/senha, cookie de sessão, logout, sincronização de perfil e proteção server-side existem.
- [x] `profiles` do Supabase é a fonte de verdade do papel de negócio; `users` legado do starter permanece apenas por compatibilidade.
- [x] Papéis obrigatórios `customer`, `employee` e `admin` são verificados no servidor, incluindo perfil ativo.
- [x] Primeiro login Supabase cria/sincroniza o perfil real `customer`; `/`, `/login` e `/cadastro` oferecem entrada/cadastro explícitos, com confirmação visual em `/email-confirmado`.
- [x] Testes automatizados cobrem isolamento entre cliente, funcionário e administração, além de bloqueio de perfil inativo.
- [ ] Cobertura automatizada específica para login inválido e expiração de sessão continua recomendada.

## Etapa 05 — Banco de dados e Supabase

- [x] Migrações versionadas, relacionamentos, constraints, índices, RLS e RPCs do domínio estão aplicados no projeto Supabase `dcucwvynaqdmpuejdtfa`.
- [x] `0003_market_transactions.sql`, `0004_rpc_hardening.sql`, `0005_market_completion_foundation.sql`, `0006_rpc_privilege_hardening.sql` e `0007_foreign_key_indexes.sql` cobrem pedido atômico, reserva/consumo de estoque, pagamentos, retirada, ajustes, notificações, configurações, expiração, token perdido, separação parcial, execução exclusiva das RPCs pelo `service_role` e índices de relacionamento.
- [x] A migração 0005 foi revisada: é aditiva e não contém `DROP`, `TRUNCATE` ou `DELETE`.
- [x] Estado comercial final confirmado vazio: produtos, pedidos, ajustes de estoque, notificações e devoluções sem registros; nenhum dado fictício foi persistido.

## Etapa 06 — Catálogo e estoque

- [x] Leitura server-side de produtos e categorias.
- [x] CRUD real de produtos e categorias, incluindo nome, slug, descrição, SKU, imagem, preço, preço comparativo, unidade, categoria, disponibilidade e desativação.
- [x] Ajuste de inventário com estoque mínimo, reservado, validação de quantidade e histórico visual/auditado de ajustes; estoque inicial permanece em zero quando não há cadastro comercial.
- [x] Nenhum produto, preço, imagem ou estoque fictício foi cadastrado.

## Etapa 07 — Compra e acompanhamento do cliente

- [x] Catálogo, carrinho em memória, quantidades, remoção, cálculo financeiro no servidor, criação idempotente de pedido, histórico e token existem.
- [x] Estoque é reservado atomicamente na criação; reservas são liberadas na expiração/cancelamento conforme RPC server-side.
- [x] Cliente escolhe `Pagar agora` ou `Retirar na loja`, vê resumo, total persistido, status financeiro, status operacional, token e validade.
- [x] Carrinho aparece como ícone flutuante com contador e drawer lateral responsivo; checkout e escolha de pagamento permanecem reais no domínio existente.
- [x] Token perdido pode ser substituído; o anterior é revogado e a operação é auditada.

## Etapa 08 — Pagamentos

- [x] `pay_in_app` possui tela profissional e simulação temporária autorizada: a aprovação ocorre somente no domínio, persiste `paid` e usa `provider = temporary_simulation`, sem gateway, comprovante ou identificador financeiro inventado.
- [x] `pay_at_pickup` permanece pendente até confirmação explícita por funcionário/admin autorizado e usa `provider = cash_at_pickup`.
- [x] Status financeiro e operacional são independentes; token ou geração/validação de token não confirmam pagamento.
- [x] Retirada com pagamento pendente é bloqueada server-side.
- [ ] Pagamento online real, checkout, webhook, credenciais, recusa, cancelamento e reembolso dependem do provedor e das políticas reais do negócio.

## Etapa 09 — Token de retirada

- [x] Geração server-side, HMAC, hash, ciphertext AES-GCM, validade, uso único e auditoria existem.
- [x] Consumo do token altera retirada, pedido e estoque atomicamente sob lock; tentativa revogada, expirada ou reutilizada é auditada.
- [x] Token não equivale a pagamento; a validação confirma o pagamento antes de liberar a entrega.
- [ ] Teste concorrente automatizado dedicado no runner ainda é recomendado além dos ensaios revertidos de replay/idempotência.

## Etapa 10 — Área do funcionário

- [x] Fila operacional, detalhes dos itens, status financeiro, status operacional, separação parcial e campo de token existem.
- [x] Funcionário/admin ativo pode confirmar pagamento presencial; a validação do token permanece uma ação independente.
- [x] Atualização de item limita quantidade separada à quantidade pedida e registra auditoria.
- [x] Mensagens bloqueiam claramente pagamento pendente, token inválido, pedido não liberado, token expirado, revogado ou reutilizado.

## Etapa 11 — Painel administrativo

- [x] Dashboard usa indicadores consultados do banco, sem números comerciais fictícios.
- [x] Pedidos administrativos possuem filtros, pesquisa, status, situação financeira e transições autorizadas.
- [x] Produtos, categorias, estoque, histórico de ajustes, perfis/equipe e auditoria possuem consultas/mutations server-side.
- [x] Expiração manual de reservas está disponível e usa RPC; a regra também pode ser executada server-side.
- [x] Configurações operacionais persistem fuso horário, duração de janela, pedidos parciais, contingência e política de devolução.
- [x] Devoluções possuem estrutura operacional, mas não fazem reembolso financeiro automático.

## Etapa 12 — Notificações

- [x] Notificações internas são criadas por eventos de criação de pedido, alteração de pagamento e alteração de status; leitura usa procedure server-side.
- [x] Não foi inventado canal externo, destinatário, horário ou credencial.
- [ ] E-mail, WhatsApp, push ou SMS dependem de definição de canal, credenciais e política de comunicação.

## Etapa 13 — Integração e testes de domínio

- [x] Contrato de `pay_in_app`, distinção entre pagamento simulado/presencial e invariantes SQL de token/pagamento/retirada cobertos em `server/market-contract.test.ts`.
- [x] Contratos de autorização server-side entre papéis cobertos em `server/authorization.test.ts`.
- [x] Ensaios de RPC, replay/idempotência e integridade foram executados em transações revertidas; o banco permaneceu comercialmente vazio.
- [ ] Testes autenticados de interface e teste concorrente dedicado dependem de sessão real autorizada/infraestrutura de teste segura.

## Etapa 14 — Auditoria visual

- [x] Home pública conferida em celular, tablet e desktop quanto a logo, paleta, tipografia, controles e cortes aparentes.
- [x] Tela pública de autenticação foi estruturada para celular, tablet e desktop, com estados de loading, erro, conta inativa, CTA de login/cadastro e navegação explícita.
- [ ] Cliente, funcionário e administração autenticados ainda precisam de uma sessão real autorizada para auditoria visual comprovada; não será criada conta fictícia.

## Etapa 15 — Validação técnica final e entrega

- [x] `pnpm check`, `pnpm test`, `pnpm build` e `git diff --check` reexecutados após a última mudança.
- [x] Health check, manifesto e rotas principais, incluindo `/administracao/configuracoes`, validados por HTTP.
- [x] Exposição de segredos e privilégios revisada: a chave de serviço fica server-side, o frontend não recebe credenciais Supabase e as RPCs `SECURITY DEFINER` do domínio não são executáveis por `anon`/`authenticated`.
- [x] Publicação automática está desligada e nenhuma publicação/deploy em produção foi realizado.
- [x] Novo checkpoint foi registrado em `origin/main` após os testes finais e revisão do Git; publicação permanece desligada.

## Dependências externas que ainda impedem a conclusão comercial completa

- Provedor e credenciais de pagamento online, checkout e webhook.
- Canais/credenciais de notificações externas.
- Regras definitivas de horários, janelas, pedidos parciais, cancelamento, devolução, token perdido e contingência.
- Dados reais de catálogo, categorias, preços, unidades, imagens e estoque.
- Política de retenção de auditoria, privacidade, termos e operação.
- Sessão real autorizada para completar a auditoria visual das áreas protegidas.

## Estado seguro de entrega

O sistema está estruturalmente ampliado e pronto para receber dados e integrações reais, mas o banco comercial permanece vazio. Não foram cadastrados usuários, produtos, preços, estoques, pedidos, pagamentos, tokens ou dados fictícios. O pagamento online continua explicitamente temporário/simulado até integração posterior pelo responsável do negócio.
