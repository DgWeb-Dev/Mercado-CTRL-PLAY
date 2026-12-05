-- Mercado CTRL+PLAY: transações e integridade operacional.
-- Migração aditiva: não remove tabelas nem dados comerciais.

alter table public.orders
  add column if not exists client_request_id text;

create unique index if not exists idx_orders_customer_request
  on public.orders (customer_id, client_request_id)
  where client_request_id is not null;

create table if not exists public.inventory_adjustments (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  quantity_delta integer not null check (quantity_delta <> 0),
  reason text not null,
  actor_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_inventory_adjustments_product_created
  on public.inventory_adjustments (product_id, created_at desc);

alter table public.inventory_adjustments enable row level security;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'trg_profiles_updated_at') then
    create trigger trg_profiles_updated_at before update on public.profiles
      for each row execute function public.set_updated_at();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_categories_updated_at') then
    create trigger trg_categories_updated_at before update on public.categories
      for each row execute function public.set_updated_at();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_products_updated_at') then
    create trigger trg_products_updated_at before update on public.products
      for each row execute function public.set_updated_at();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_inventory_updated_at') then
    create trigger trg_inventory_updated_at before update on public.inventory
      for each row execute function public.set_updated_at();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_orders_updated_at') then
    create trigger trg_orders_updated_at before update on public.orders
      for each row execute function public.set_updated_at();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_payments_updated_at') then
    create trigger trg_payments_updated_at before update on public.payments
      for each row execute function public.set_updated_at();
  end if;
end;
$$;

create or replace function public.create_market_order(
  p_customer_id uuid,
  p_items jsonb,
  p_payment_method text,
  p_customer_notes text,
  p_order_number text,
  p_client_request_id text,
  p_token_hash text,
  p_token_preview text,
  p_token_ciphertext text,
  p_expires_at timestamptz
)
returns table(order_id uuid, order_number text, created boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
  item jsonb;
  v_product_id uuid;
  v_item_quantity integer;
  v_product_name text;
  v_unit text;
  v_price_cents integer;
  v_quantity integer;
  v_reserved_quantity integer;
  v_subtotal integer := 0;
  v_order_id uuid;
  v_existing_order public.orders%rowtype;
begin
  if p_customer_id is null then
    raise exception using message = 'Cliente inválido';
  end if;

  if p_payment_method <> 'pay_at_pickup' then
    raise exception using message = 'Pagamento pelo app indisponível até a configuração de um provedor real';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 30 then
    raise exception using message = 'O pedido precisa ter entre 1 e 30 itens diferentes';
  end if;

  if p_order_number is null or length(trim(p_order_number)) < 8 then
    raise exception using message = 'Número do pedido inválido';
  end if;

  if p_token_hash is null or p_token_preview is null or p_token_ciphertext is null or p_expires_at is null then
    raise exception using message = 'Dados do token de retirada incompletos';
  end if;

  if p_client_request_id is not null then
    select * into v_existing_order
    from public.orders
    where customer_id = p_customer_id and client_request_id = p_client_request_id
    for update;
    if found then
      return query select v_existing_order.id, v_existing_order.order_number, false;
      return;
    end if;
  end if;

  for item in select value from jsonb_array_elements(p_items) loop
    begin
      v_product_id := (item ->> 'productId')::uuid;
      v_item_quantity := (item ->> 'quantity')::integer;
    exception when others then
      raise exception using message = 'Item do pedido inválido';
    end;
    if v_product_id is null or v_item_quantity is null or v_item_quantity < 1 or v_item_quantity > 99 then
      raise exception using message = 'Quantidade de item inválida';
    end if;
  end loop;

  if exists (
    select 1
    from (
      select value ->> 'productId' as product_id, count(*) as item_count
      from jsonb_array_elements(p_items)
      group by value ->> 'productId'
      having count(*) > 1
    ) duplicates
  ) then
    raise exception using message = 'O pedido não pode repetir o mesmo produto';
  end if;

  -- Os locks seguem a ordem do UUID para reduzir risco de deadlock entre pedidos concorrentes.
  for v_product_id, v_item_quantity in
    select (value ->> 'productId')::uuid, (value ->> 'quantity')::integer
    from jsonb_array_elements(p_items)
    order by (value ->> 'productId')::uuid
  loop
    select p.name, p.unit, p.price_cents, i.quantity, i.reserved_quantity
      into v_product_name, v_unit, v_price_cents, v_quantity, v_reserved_quantity
    from public.products p
    join public.inventory i on i.product_id = p.id
    where p.id = v_product_id and p.is_active = true
    for update of p, i;

    if not found then
      raise exception using message = 'Um ou mais produtos não estão disponíveis ou não possuem estoque configurado';
    end if;

    if v_quantity - v_reserved_quantity < v_item_quantity then
      raise exception using message = format('Estoque insuficiente para o produto %s', v_product_name);
    end if;

    update public.inventory
      set reserved_quantity = reserved_quantity + v_item_quantity
    where product_id = v_product_id;

    v_subtotal := v_subtotal + (v_price_cents * v_item_quantity);
  end loop;

  insert into public.orders (
    order_number, customer_id, status, payment_method, payment_status,
    subtotal_cents, discount_cents, total_cents, customer_notes, client_request_id
  ) values (
    p_order_number, p_customer_id, 'confirmed', p_payment_method, 'pending',
    v_subtotal, 0, v_subtotal, nullif(trim(p_customer_notes), ''), p_client_request_id
  ) returning id into v_order_id;

  for item in select value from jsonb_array_elements(p_items) loop
    v_product_id := (item ->> 'productId')::uuid;
    v_item_quantity := (item ->> 'quantity')::integer;

    select p.name, p.unit, p.price_cents
      into v_product_name, v_unit, v_price_cents
    from public.products p
    where p.id = v_product_id;

    insert into public.order_items (
      order_id, product_id, product_name, unit, quantity, unit_price_cents, total_price_cents
    ) values (
      v_order_id, v_product_id, v_product_name, v_unit, v_item_quantity,
      v_price_cents, v_price_cents * v_item_quantity
    );
  end loop;

  insert into public.payments (order_id, amount_cents, status)
    values (v_order_id, v_subtotal, 'pending');

  insert into public.pickup_tokens (
    order_id, token_hash, token_preview, token_ciphertext, expires_at
  ) values (
    v_order_id, p_token_hash, p_token_preview, p_token_ciphertext, p_expires_at
  );

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, outcome, metadata)
    values (
      p_customer_id, 'order.created', 'order', v_order_id, 'success',
      jsonb_build_object('order_number', p_order_number, 'payment_method', p_payment_method)
    );

  return query select v_order_id, p_order_number, true;
end;
$$;

create or replace function public.consume_pickup_token(
  p_actor_id uuid,
  p_token_hash text,
  p_now timestamptz default now()
)
returns table(ok boolean, reason text, result_order_id uuid, result_order_number text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_token public.pickup_tokens%rowtype;
  v_order public.orders%rowtype;
  v_actor_role text;
  v_actor_active boolean;
  v_actor_for_audit uuid;
  v_reason text;
begin
  select id, role, is_active into v_actor_for_audit, v_actor_role, v_actor_active
  from public.profiles where id = p_actor_id;

  if v_actor_for_audit is null or not v_actor_active or v_actor_role not in ('employee', 'admin') then
    insert into public.audit_logs (actor_id, action, entity_type, outcome, metadata)
      values (v_actor_for_audit, 'pickup.validation_failed', 'pickup_token', 'failure', jsonb_build_object('reason', 'Operador sem permissão'));
    return query select false, 'Operador sem permissão', null::uuid, null::text;
    return;
  end if;

  select * into v_token
  from public.pickup_tokens
  where token_hash = p_token_hash
  for update;

  if not found then
    insert into public.audit_logs (actor_id, action, entity_type, outcome, metadata)
      values (v_actor_for_audit, 'pickup.validation_failed', 'pickup_token', 'failure', jsonb_build_object('reason', 'Token não encontrado'));
    return query select false, 'Token não encontrado ou inválido', null::uuid, null::text;
    return;
  end if;

  if v_token.used_at is not null then
    v_reason := 'Este token já foi utilizado';
  elsif v_token.expires_at < p_now then
    v_reason := 'Este token expirou';
  end if;

  if v_reason is not null then
    insert into public.audit_logs (actor_id, action, entity_type, entity_id, outcome, metadata)
      values (v_actor_for_audit, 'pickup.validation_failed', 'order', v_token.order_id, 'failure', jsonb_build_object('reason', v_reason));
    return query select false, v_reason, v_token.order_id, null::text;
    return;
  end if;

  select * into v_order from public.orders where id = v_token.order_id for update;
  if not found then
    insert into public.audit_logs (actor_id, action, entity_type, entity_id, outcome, metadata)
      values (v_actor_for_audit, 'pickup.validation_failed', 'pickup_token', v_token.id, 'failure', jsonb_build_object('reason', 'Pedido não encontrado'));
    return query select false, 'Pedido não encontrado', null::uuid, null::text;
    return;
  end if;

  if v_order.status not in ('confirmed', 'preparing', 'ready_for_pickup') then
    v_reason := 'Pedido não está disponível para retirada';
  elsif v_order.payment_method = 'pay_in_app' and v_order.payment_status <> 'paid' then
    v_reason := 'Pagamento do app ainda não foi confirmado';
  end if;

  if v_reason is not null then
    insert into public.audit_logs (actor_id, action, entity_type, entity_id, outcome, metadata)
      values (v_actor_for_audit, 'pickup.validation_failed', 'order', v_order.id, 'failure', jsonb_build_object('reason', v_reason, 'order_number', v_order.order_number));
    return query select false, v_reason, v_order.id, v_order.order_number;
    return;
  end if;

  update public.pickup_tokens set used_at = p_now where id = v_token.id;

  insert into public.pickups (order_id, pickup_token_id, validated_by, status)
    values (v_order.id, v_token.id, v_actor_for_audit, 'completed');

  update public.orders
    set status = 'picked_up',
        payment_status = case when payment_method = 'pay_at_pickup' then 'paid' else payment_status end,
        updated_at = p_now
  where id = v_order.id;

  if v_order.payment_method = 'pay_at_pickup' then
    update public.payments
      set status = 'paid', paid_at = p_now, updated_at = p_now
    where order_id = v_order.id;
  end if;

  update public.inventory i
    set quantity = greatest(0, i.quantity - oi.quantity)
  from public.order_items oi
  where oi.order_id = v_order.id and oi.product_id = i.product_id;

  update public.inventory i
    set reserved_quantity = greatest(0, i.reserved_quantity - oi.quantity)
  from public.order_items oi
  where oi.order_id = v_order.id and oi.product_id = i.product_id;

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, outcome, metadata)
    values (v_actor_for_audit, 'pickup.validated', 'order', v_order.id, 'success', jsonb_build_object('order_number', v_order.order_number));

  return query select true, 'Retirada validada', v_order.id, v_order.order_number;
end;
$$;

create or replace function public.transition_market_order(
  p_actor_id uuid,
  p_order_id uuid,
  p_next_status text,
  p_reason text default null
)
returns table(ok boolean, reason text, result_order_number text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_role text;
  v_actor_active boolean;
  v_order public.orders%rowtype;
  v_reason text;
begin
  select role, is_active into v_actor_role, v_actor_active
  from public.profiles where id = p_actor_id;

  if not coalesce(v_actor_active, false) or v_actor_role not in ('employee', 'admin') then
    insert into public.audit_logs (actor_id, action, entity_type, entity_id, outcome, metadata)
      values (p_actor_id, 'order.transition_failed', 'order', p_order_id, 'failure', jsonb_build_object('reason', 'Operador sem permissão'));
    return query select false, 'Operador sem permissão', null::text;
    return;
  end if;

  if p_next_status not in ('preparing', 'ready_for_pickup', 'cancelled') then
    return query select false, 'Transição não permitida', null::text;
    return;
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    return query select false, 'Pedido não encontrado', null::text;
    return;
  end if;

  if p_next_status = 'preparing' and v_order.status not in ('confirmed', 'preparing') then
    v_reason := 'Pedido não pode entrar em separação neste estado';
  elsif p_next_status = 'ready_for_pickup' and v_order.status not in ('confirmed', 'preparing') then
    v_reason := 'Pedido não pode ficar pronto neste estado';
  elsif p_next_status = 'cancelled' and v_order.status in ('picked_up', 'cancelled') then
    v_reason := 'Pedido não pode ser cancelado neste estado';
  end if;

  if v_reason is not null then
    insert into public.audit_logs (actor_id, action, entity_type, entity_id, outcome, metadata)
      values (p_actor_id, 'order.transition_failed', 'order', v_order.id, 'failure', jsonb_build_object('reason', v_reason, 'from', v_order.status, 'to', p_next_status));
    return query select false, v_reason, v_order.order_number;
    return;
  end if;

  if p_next_status = 'cancelled' then
    update public.inventory i
      set reserved_quantity = greatest(0, i.reserved_quantity - oi.quantity)
    from public.order_items oi
    where oi.order_id = v_order.id and oi.product_id = i.product_id;
  end if;

  update public.orders
    set status = p_next_status, updated_at = now()
  where id = v_order.id;

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, outcome, metadata)
    values (p_actor_id, 'order.transitioned', 'order', v_order.id, 'success', jsonb_build_object('from', v_order.status, 'to', p_next_status, 'reason', p_reason));

  return query select true, 'Pedido atualizado', v_order.order_number;
end;
$$;

create or replace function public.adjust_market_inventory(
  p_actor_id uuid,
  p_product_id uuid,
  p_quantity_delta integer,
  p_reason text
)
returns table(ok boolean, reason text, new_quantity integer, new_reserved_quantity integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_active boolean;
  v_quantity integer;
  v_reserved integer;
  v_new_quantity integer;
begin
  select role, is_active into v_role, v_active from public.profiles where id = p_actor_id;
  if not coalesce(v_active, false) or v_role <> 'admin' then
    return query select false, 'Apenas administradores podem ajustar estoque', null::integer, null::integer;
    return;
  end if;
  if p_quantity_delta is null or p_quantity_delta = 0 or nullif(trim(p_reason), '') is null then
    return query select false, 'Ajuste e motivo são obrigatórios', null::integer, null::integer;
    return;
  end if;

  select quantity, reserved_quantity into v_quantity, v_reserved
  from public.inventory where product_id = p_product_id for update;
  if not found then
    return query select false, 'Estoque do produto não encontrado', null::integer, null::integer;
    return;
  end if;

  v_new_quantity := v_quantity + p_quantity_delta;
  if v_new_quantity < v_reserved then
    return query select false, 'O estoque não pode ficar abaixo da quantidade reservada', v_quantity, v_reserved;
    return;
  end if;

  update public.inventory set quantity = v_new_quantity where product_id = p_product_id;
  insert into public.inventory_adjustments(product_id, quantity_delta, reason, actor_id)
    values (p_product_id, p_quantity_delta, trim(p_reason), p_actor_id);
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, outcome, metadata)
    values (p_actor_id, 'inventory.adjusted', 'product', p_product_id, 'success', jsonb_build_object('delta', p_quantity_delta, 'reason', trim(p_reason), 'new_quantity', v_new_quantity));

  return query select true, 'Estoque atualizado', v_new_quantity, v_reserved;
end;
$$;

revoke all on function public.create_market_order(uuid, jsonb, text, text, text, text, text, text, text, timestamptz) from public;
revoke all on function public.consume_pickup_token(uuid, text, timestamptz) from public;
revoke all on function public.transition_market_order(uuid, uuid, text, text) from public;
revoke all on function public.adjust_market_inventory(uuid, uuid, integer, text) from public;
