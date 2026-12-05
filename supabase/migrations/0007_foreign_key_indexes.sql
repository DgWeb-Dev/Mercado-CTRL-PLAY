-- Mercado CTRL+PLAY: índices de suporte às chaves estrangeiras do domínio.
-- Migração aditiva; não altera dados, registros ou permissões.

create index if not exists idx_audit_logs_actor on public.audit_logs (actor_id);
create index if not exists idx_inventory_adjustments_actor on public.inventory_adjustments (actor_id);
create index if not exists idx_market_settings_updated_by on public.market_settings (updated_by);
create index if not exists idx_notifications_order on public.notifications (order_id);
create index if not exists idx_order_items_product on public.order_items (product_id);
create index if not exists idx_order_returns_decided_by on public.order_returns (decided_by);
create index if not exists idx_order_returns_requested_by on public.order_returns (requested_by);
create index if not exists idx_payments_confirmed_by on public.payments (confirmed_by);
create index if not exists idx_pickup_tokens_created_by on public.pickup_tokens (created_by);
create index if not exists idx_pickups_pickup_token on public.pickups (pickup_token_id);
create index if not exists idx_pickups_validated_by on public.pickups (validated_by);
create index if not exists idx_products_category on public.products (category_id);
