# Fluxos de pedido e retirada

## Cliente

1. O cliente autenticado acessa o catálogo real do Supabase.
2. O carrinho fica em memória no navegador, mas aparece como ícone flutuante com contador e drawer lateral; não ocupa permanentemente a página.
3. O cliente escolhe `pay_in_app` ou `pay_at_pickup`.
4. A criação envia apenas produto, quantidade, método e `clientRequestId`. O servidor valida os dados e calcula valores.
5. A RPC cria o pedido de forma idempotente, grava itens/snapshot, reserva estoque, cria o token e registra eventos.
6. O histórico consulta somente pedidos do perfil autenticado.

## Pagamentos preservados

- `pay_in_app`: continua sendo simulação temporária autorizada. A tela deixa explícito que não existe cobrança, gateway, checkout externo, webhook, comprovante ou identificador financeiro real. A confirmação chama apenas a RPC de simulação e persiste `provider = temporary_simulation` e `paid` no domínio.
- `pay_at_pickup`: continua `pending` até confirmação presencial por funcionário/admin autorizado, usando `provider = cash_at_pickup` e registro do ator/data/hora.
- Token, geração de token ou validação preliminar nunca equivalem a pagamento.

## Operação

A fila operacional recebe pedidos reais em estados autorizados. A equipe pode confirmar pagamento presencial quando necessário e atualizar a separação de cada item sem exceder a quantidade pedida. O pedido só pode ficar liberado para retirada quando o status operacional e o financeiro permitirem.

## Token e retirada

O token é gerado no servidor, associado ao pedido, assinado/hashado, protegido por ciphertext AES-GCM, tem validade, uso único, revogação, substituição e auditoria. A validação server-side usa lock e a RPC `consume_pickup_token`; ela confere pedido, validade, uso, revogação, status operacional e `payment_status = paid` antes de concluir a retirada. Replay, token inválido, expirado ou revogado é auditado e não entrega a compra.

## Administração

O administrador trabalha com dados reais para catálogo, categorias, preços, disponibilidade, estoque, pedidos, equipe, perfis, auditoria, configurações, expiração e devoluções operacionais. Nenhuma tela cria indicadores ou produtos demonstrativos. Dados reais devem ser cadastrados pela operação responsável.
