-- Mercado CTRL+PLAY: restringe RPCs SECURITY DEFINER ao backend server-side.
-- Migração somente de privilégios; não altera dados, tabelas ou registros comerciais.

revoke all on function public.adjust_market_inventory(uuid, uuid, integer, text) from public, anon, authenticated;
revoke all on function public.confirm_pickup_payment(uuid, uuid) from public, anon, authenticated;
revoke all on function public.consume_pickup_token(uuid, text, timestamptz) from public, anon, authenticated;
revoke all on function public.create_market_order(uuid, jsonb, text, text, text, text, text, text, text, timestamptz) from public, anon, authenticated;
revoke all on function public.expire_market_reservations(timestamptz) from public, anon, authenticated;
revoke all on function public.mark_market_notification_read(uuid, uuid) from public, anon, authenticated;
revoke all on function public.rotate_pickup_token(uuid, uuid, text, text, text, timestamptz) from public, anon, authenticated;
revoke all on function public.set_market_notification() from public, anon, authenticated;
revoke all on function public.set_market_setting(uuid, text, jsonb, text) from public, anon, authenticated;
revoke all on function public.simulate_market_payment(uuid, uuid) from public, anon, authenticated;
revoke all on function public.transition_market_order(uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.update_order_item_fulfillment(uuid, uuid, text, integer) from public, anon, authenticated;
revoke all on function public.rls_auto_enable() from public, anon, authenticated;

grant execute on function public.adjust_market_inventory(uuid, uuid, integer, text) to service_role;
grant execute on function public.confirm_pickup_payment(uuid, uuid) to service_role;
grant execute on function public.consume_pickup_token(uuid, text, timestamptz) to service_role;
grant execute on function public.create_market_order(uuid, jsonb, text, text, text, text, text, text, text, timestamptz) to service_role;
grant execute on function public.expire_market_reservations(timestamptz) to service_role;
grant execute on function public.mark_market_notification_read(uuid, uuid) to service_role;
grant execute on function public.rotate_pickup_token(uuid, uuid, text, text, text, timestamptz) to service_role;
grant execute on function public.set_market_setting(uuid, text, jsonb, text) to service_role;
grant execute on function public.simulate_market_payment(uuid, uuid) to service_role;
grant execute on function public.transition_market_order(uuid, uuid, text, text) to service_role;
grant execute on function public.update_order_item_fulfillment(uuid, uuid, text, integer) to service_role;
