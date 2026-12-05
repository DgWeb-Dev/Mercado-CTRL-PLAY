-- Mercado CTRL+PLAY: fundação de conclusão operacional.
-- Migração aditiva: preserva tabelas e dados existentes; não cria dados comerciais.

alter table public.orders
  add column if not exists reservation_expires_at timestamptz,
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancellation_reason text;

alter table public.payments
  add column if not exists confirmed_by uuid references public.profiles(id) on delete set null,
  add column if not exists confirmed_at timestamptz;

alter table public.pickup_tokens
  add column if not exists revoked_at timestamptz;

alter table public.order_items
  add column if not exists fulfillment_status text not null default 'pending',
  add column if not exists fulfilled_quantity integer not null default 0;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'order_items_fulfillment_status_check'
  ) then
    alter table public.order_items add constraint order_items_fulfillment_status_check
      check (fulfillment_status in ('pending', 'separated', 'unavailable', 'cancelled'));
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'order_items_fulfilled_quantity_check'
  ) then
    alter table public.order_items add constraint order_items_fulfilled_quantity_check
      check (fulfilled_quantity >= 0 and fulfilled_quantity <= quantity);
  end if;
end;
$$;

update public.orders
set reservation_expires_at = coalesce(reservation_expires_at, placed_at + interval '48 hours')
where reservation_expires_at is null;

create index if not exists idx_orders_reservation_expiry
  on public.orders (reservation_expires_at, status, payment_status)
  where status in ('pending_payment', 'confirmed', 'preparing', 'ready_for_pickup');

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  order_id uuid references public.orders(id) on delete cascade,
  event_type text not null,
  title text not null,
  body text not null,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_notifications_profile_created
  on public.notifications (profile_id, created_at desc);

alter table public.notifications enable row level security;

create table if not exists public.market_settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  description text,
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.market_settings enable row level security;

create table if not exists public.order_returns (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  requested_by uuid not null references public.profiles(id) on delete restrict,
  status text not null default 'requested' check (status in ('requested', 'approved', 'rejected', 'completed')),
  reason text not null,
  amount_cents integer not null default 0 check (amount_cents >= 0),
  decided_by uuid references public.profiles(id) on delete set null,
  decided_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_order_returns_order_created
  on public.order_returns (order_id, created_at desc);

alter table public.order_returns enable row level security;

create or replace function public.set_market_notification()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event text;
  v_title text;
  v_body text;
begin
  if tg_op = 'INSERT' then
    v_event := 'order.created';
    v_title := 'Pedido recebido';
    v_body := format('O pedido %s foi recebido e aguarda a operação.', new.order_number);
  elsif old.payment_status is distinct from new.payment_status then
    v_event := 'payment.updated';
    v_title := case when new.payment_status = 'paid' then 'Pagamento confirmado' else 'Status do pagamento atualizado' end;
    v_body := format('O pagamento do pedido %s está %s.', new.order_number, upper(new.payment_status));
  elsif old.status is distinct from new.status then
    v_event := 'order.status_changed';
    v_title := 'Status do pedido atualizado';
    v_body := format('O pedido %s agora está em %s.', new.order_number, replace(new.status, '_', ' '));
  else
    return new;
  end if;

  insert into public.notifications(profile_id, order_id, event_type, title, body)
  values (new.customer_id, new.id, v_event, v_title, v_body);
  return new;
end;
$$;

do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'trg_orders_market_notifications') then
    create trigger trg_orders_market_notifications
      after insert or update of status, payment_status on public.orders
      for each row execute function public.set_market_notification();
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
  if not exists (select 1 from public.profiles where id = p_customer_id and is_active and role = 'customer') then
    raise exception using message = 'Perfil de cliente inativo ou inválido';
  end if;
  if p_payment_method not in ('pay_at_pickup', 'pay_in_app') then
    raise exception using message = 'Modalidade de pagamento inválida';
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

    update public.inventory set reserved_quantity = reserved_quantity + v_item_quantity where product_id = v_product_id;
    v_subtotal := v_subtotal + (v_price_cents * v_item_quantity);
  end loop;

  insert into public.orders (
    order_number, customer_id, status, payment_method, payment_status,
    subtotal_cents, discount_cents, total_cents, customer_notes, client_request_id, reservation_expires_at
  ) values (
    p_order_number, p_customer_id,
    case when p_payment_method = 'pay_in_app' then 'pending_payment' else 'confirmed' end,
    p_payment_method, 'pending', v_subtotal, 0, v_subtotal,
    nullif(trim(p_customer_notes), ''), p_client_request_id, p_expires_at
  ) returning id into v_order_id;

  for item in select value from jsonb_array_elements(p_items) loop
    v_product_id := (item ->> 'productId')::uuid;
    v_item_quantity := (item ->> 'quantity')::integer;
    select p.name, p.unit, p.price_cents into v_product_name, v_unit, v_price_cents from public.products p where p.id = v_product_id;
    insert into public.order_items (order_id, product_id, product_name, unit, quantity, unit_price_cents, total_price_cents)
    values (v_order_id, v_product_id, v_product_name, v_unit, v_item_quantity, v_price_cents, v_price_cents * v_item_quantity);
  end loop;

  insert into public.payments (order_id, amount_cents, status)
    values (v_order_id, v_subtotal, 'pending');
  insert into public.pickup_tokens (order_id, token_hash, token_preview, token_ciphertext, expires_at, created_by)
    values (v_order_id, p_token_hash, p_token_preview, p_token_ciphertext, p_expires_at, p_customer_id);
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, outcome, metadata)
    values (p_customer_id, 'order.created', 'order', v_order_id, 'success', jsonb_build_object('order_number', p_order_number, 'payment_method', p_payment_method, 'payment_simulation_available', p_payment_method = 'pay_in_app'));

  return query select v_order_id, p_order_number, true;
end;
$$;

create or replace function public.simulate_market_payment(
  p_customer_id uuid,
  p_order_id uuid
)
returns table(ok boolean, reason text, result_order_number text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders%rowtype;
  v_payment public.payments%rowtype;
begin
  if not exists (select 1 from public.profiles where id = p_customer_id and is_active and role = 'customer') then
    return query select false, 'Perfil de cliente inativo ou inválido', null::text;
    return;
  end if;

  select * into v_order from public.orders where id = p_order_id and customer_id = p_customer_id for update;
  if not found then
    return query select false, 'Pedido não encontrado', null::text;
    return;
  end if;
  if v_order.payment_method <> 'pay_in_app' then
    return query select false, 'Este pedido foi configurado para pagamento na retirada', v_order.order_number;
    return;
  end if;
  if v_order.payment_status = 'paid' then
    return query select true, 'Pagamento simulado já confirmado', v_order.order_number;
    return;
  end if;
  if v_order.status in ('cancelled', 'picked_up') then
    return query select false, 'Pedido não pode receber pagamento neste estado', v_order.order_number;
    return;
  end if;

  select * into v_payment from public.payments where order_id = p_order_id for update;
  if not found then
    return query select false, 'Registro financeiro não encontrado', v_order.order_number;
    return;
  end if;

  update public.payments
    set status = 'paid', provider = 'temporary_simulation', provider_payment_id = null,
        paid_at = now(), updated_at = now()
  where id = v_payment.id;
  update public.orders
    set status = 'confirmed', payment_status = 'paid', updated_at = now()
  where id = v_order.id;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, outcome, metadata)
    values (p_customer_id, 'payment.simulated', 'order', v_order.id, 'success', jsonb_build_object('order_number', v_order.order_number, 'temporary_only', true));

  return query select true, 'Pagamento simulado aprovado; nenhuma transação financeira real foi realizada', v_order.order_number;
end;
$$;

create or replace function public.confirm_pickup_payment(
  p_actor_id uuid,
  p_order_id uuid
)
returns table(ok boolean, reason text, result_order_number text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_active boolean;
  v_order public.orders%rowtype;
  v_payment public.payments%rowtype;
begin
  select role, is_active into v_role, v_active from public.profiles where id = p_actor_id;
  if not coalesce(v_active, false) or v_role not in ('employee', 'admin') then
    insert into public.audit_logs(actor_id, action, entity_type, entity_id, outcome, metadata)
      values (p_actor_id, 'payment.confirmation_failed', 'order', p_order_id, 'failure', jsonb_build_object('reason', 'Operador sem permissão'));
    return query select false, 'Operador sem permissão', null::text;
    return;
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    return query select false, 'Pedido não encontrado', null::text;
    return;
  end if;
  if v_order.payment_method <> 'pay_at_pickup' or v_order.payment_status <> 'pending' then
    return query select false, 'Este pedido não possui pagamento presencial pendente', v_order.order_number;
    return;
  end if;
  if v_order.status in ('cancelled', 'picked_up') then
    return query select false, 'Pedido não pode receber confirmação neste estado', v_order.order_number;
    return;
  end if;

  select * into v_payment from public.payments where order_id = p_order_id for update;
  if not found then
    return query select false, 'Registro financeiro não encontrado', v_order.order_number;
    return;
  end if;

  update public.payments
    set status = 'paid', provider = 'cash_at_pickup', provider_payment_id = null,
        paid_at = now(), confirmed_by = p_actor_id, confirmed_at = now(), updated_at = now()
  where id = v_payment.id;
  update public.orders set payment_status = 'paid', updated_at = now() where id = v_order.id;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, outcome, metadata)
    values (p_actor_id, 'payment.confirmed_at_pickup', 'order', v_order.id, 'success', jsonb_build_object('order_number', v_order.order_number));

  return query select true, 'Pagamento presencial confirmado', v_order.order_number;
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
  select id, role, is_active into v_actor_for_audit, v_actor_role, v_actor_active from public.profiles where id = p_actor_id;
  if v_actor_for_audit is null or not v_actor_active or v_actor_role not in ('employee', 'admin') then
    insert into public.audit_logs(actor_id, action, entity_type, outcome, metadata)
      values (v_actor_for_audit, 'pickup.validation_failed', 'pickup_token', 'failure', jsonb_build_object('reason', 'Operador sem permissão'));
    return query select false, 'Operador sem permissão', null::uuid, null::text;
    return;
  end if;

  select * into v_token from public.pickup_tokens where token_hash = p_token_hash for update;
  if not found then
    insert into public.audit_logs(actor_id, action, entity_type, outcome, metadata)
      values (v_actor_for_audit, 'pickup.validation_failed', 'pickup_token', 'failure', jsonb_build_object('reason', 'Token não encontrado'));
    return query select false, 'Token não encontrado ou inválido', null::uuid, null::text;
    return;
  end if;
  if v_token.used_at is not null then v_reason := 'Este token já foi utilizado';
  elsif v_token.revoked_at is not null then v_reason := 'Este token foi substituído ou revogado';
  elsif v_token.expires_at < p_now then v_reason := 'Este token expirou';
  end if;
  if v_reason is not null then
    insert into public.audit_logs(actor_id, action, entity_type, entity_id, outcome, metadata)
      values (v_actor_for_audit, 'pickup.validation_failed', 'order', v_token.order_id, 'failure', jsonb_build_object('reason', v_reason));
    return query select false, v_reason, v_token.order_id, null::text;
    return;
  end if;

  select * into v_order from public.orders where id = v_token.order_id for update;
  if not found then
    return query select false, 'Pedido não encontrado', null::uuid, null::text;
    return;
  end if;
  if v_order.status not in ('confirmed', 'preparing', 'ready_for_pickup') then
    v_reason := 'Pedido não está disponível para retirada';
  elsif v_order.payment_status <> 'paid' then
    v_reason := 'Pagamento ainda não confirmado; a retirada está bloqueada';
  end if;
  if v_reason is not null then
    insert into public.audit_logs(actor_id, action, entity_type, entity_id, outcome, metadata)
      values (v_actor_for_audit, 'pickup.validation_failed', 'order', v_order.id, 'failure', jsonb_build_object('reason', v_reason, 'order_number', v_order.order_number));
    return query select false, v_reason, v_order.id, v_order.order_number;
    return;
  end if;

  update public.pickup_tokens set used_at = p_now where id = v_token.id;
  insert into public.pickups(order_id, pickup_token_id, validated_by, status) values (v_order.id, v_token.id, v_actor_for_audit, 'completed');
  update public.orders set status = 'picked_up', updated_at = p_now where id = v_order.id;
  update public.inventory i set quantity = greatest(0, i.quantity - oi.quantity)
    from public.order_items oi where oi.order_id = v_order.id and oi.product_id = i.product_id;
  update public.inventory i set reserved_quantity = greatest(0, i.reserved_quantity - oi.quantity)
    from public.order_items oi where oi.order_id = v_order.id and oi.product_id = i.product_id;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, outcome, metadata)
    values (v_actor_for_audit, 'pickup.validated', 'order', v_order.id, 'success', jsonb_build_object('order_number', v_order.order_number, 'payment_status', v_order.payment_status));

  return query select true, 'Retirada validada', v_order.id, v_order.order_number;
end;
$$;

create or replace function public.expire_market_reservations(p_now timestamptz default now())
returns table(expired_count integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders%rowtype;
  v_count integer := 0;
  v_item record;
begin
  for v_order in
    select * from public.orders
    where reservation_expires_at is not null
      and reservation_expires_at <= p_now
      and status in ('pending_payment', 'confirmed', 'preparing', 'ready_for_pickup')
      and payment_status <> 'paid'
    for update skip locked
  loop
    for v_item in select product_id, quantity from public.order_items where order_id = v_order.id and product_id is not null loop
      update public.inventory set reserved_quantity = greatest(0, reserved_quantity - v_item.quantity) where product_id = v_item.product_id;
    end loop;
    update public.pickup_tokens set revoked_at = p_now where order_id = v_order.id and used_at is null;
    update public.orders set status = 'cancelled', cancelled_at = p_now, cancellation_reason = 'Reserva expirada', updated_at = p_now where id = v_order.id;
    insert into public.audit_logs(action, entity_type, entity_id, outcome, metadata)
      values ('order.expired', 'order', v_order.id, 'success', jsonb_build_object('order_number', v_order.order_number, 'reason', 'Reserva expirada'));
    v_count := v_count + 1;
  end loop;
  return query select v_count;
end;
$$;

create or replace function public.rotate_pickup_token(
  p_actor_id uuid,
  p_order_id uuid,
  p_token_hash text,
  p_token_preview text,
  p_token_ciphertext text,
  p_expires_at timestamptz
)
returns table(ok boolean, reason text, result_order_number text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders%rowtype;
  v_role text;
  v_active boolean;
begin
  select role, is_active into v_role, v_active from public.profiles where id = p_actor_id;
  if not coalesce(v_active, false) or v_role not in ('customer', 'employee', 'admin') then
    return query select false, 'Perfil sem permissão', null::text;
    return;
  end if;
  select * into v_order from public.orders where id = p_order_id and (customer_id = p_actor_id or v_role in ('employee', 'admin')) for update;
  if not found then
    return query select false, 'Pedido não encontrado', null::text;
    return;
  end if;
  if v_order.status in ('cancelled', 'picked_up') then
    return query select false, 'Este pedido não pode receber um novo token', v_order.order_number;
    return;
  end if;
  update public.pickup_tokens set revoked_at = now() where order_id = p_order_id and used_at is null and revoked_at is null;
  insert into public.pickup_tokens(order_id, token_hash, token_preview, token_ciphertext, expires_at, created_by)
    values (p_order_id, p_token_hash, p_token_preview, p_token_ciphertext, p_expires_at, p_actor_id);
  update public.orders set reservation_expires_at = p_expires_at, updated_at = now() where id = p_order_id;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, outcome, metadata)
    values (p_actor_id, 'pickup.token_rotated', 'order', p_order_id, 'success', jsonb_build_object('order_number', v_order.order_number));
  return query select true, 'Token substituído com sucesso', v_order.order_number;
end;
$$;

create or replace function public.mark_market_notification_read(p_actor_id uuid, p_notification_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.notifications set read_at = coalesce(read_at, now()) where id = p_notification_id and profile_id = p_actor_id;
  return found;
end;
$$;

create or replace function public.update_order_item_fulfillment(
  p_actor_id uuid,
  p_order_item_id uuid,
  p_status text,
  p_fulfilled_quantity integer
)
returns table(ok boolean, reason text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_active boolean;
  v_quantity integer;
  v_order_id uuid;
begin
  select role, is_active into v_role, v_active from public.profiles where id = p_actor_id;
  if not coalesce(v_active, false) or v_role not in ('employee', 'admin') then
    return query select false, 'Operador sem permissão'; return;
  end if;
  if p_status not in ('pending', 'separated', 'unavailable', 'cancelled') or p_fulfilled_quantity < 0 then
    return query select false, 'Status ou quantidade de separação inválidos'; return;
  end if;
  select quantity, order_id into v_quantity, v_order_id from public.order_items where id = p_order_item_id for update;
  if not found then return query select false, 'Item do pedido não encontrado'; return; end if;
  if p_fulfilled_quantity > v_quantity then return query select false, 'A quantidade separada não pode exceder a quantidade pedida'; return; end if;
  update public.order_items set fulfillment_status = p_status, fulfilled_quantity = p_fulfilled_quantity where id = p_order_item_id;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, outcome, metadata)
    values (p_actor_id, 'order_item.fulfillment_updated', 'order', v_order_id, 'success', jsonb_build_object('item_id', p_order_item_id, 'status', p_status, 'fulfilled_quantity', p_fulfilled_quantity));
  return query select true, 'Item atualizado';
end;
$$;

create or replace function public.set_market_setting(
  p_actor_id uuid,
  p_key text,
  p_value jsonb,
  p_description text default null
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_active boolean;
begin
  select role, is_active into v_role, v_active from public.profiles where id = p_actor_id;
  if not coalesce(v_active, false) or v_role <> 'admin' or nullif(trim(p_key), '') is null then return false; end if;
  insert into public.market_settings(key, value, description, updated_by, updated_at)
  values (trim(p_key), coalesce(p_value, '{}'::jsonb), nullif(trim(p_description), ''), p_actor_id, now())
  on conflict (key) do update set value = excluded.value, description = excluded.description, updated_by = excluded.updated_by, updated_at = now();
  insert into public.audit_logs(actor_id, action, entity_type, outcome, metadata)
    values (p_actor_id, 'market_setting.updated', 'market_setting', 'success', jsonb_build_object('key', trim(p_key)));
  return true;
end;
$$;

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
  if not exists (select 1 from pg_trigger where tgname = 'trg_order_returns_updated_at') then
    create trigger trg_order_returns_updated_at before update on public.order_returns for each row execute function public.set_updated_at();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_market_settings_updated_at') then
    create trigger trg_market_settings_updated_at before update on public.market_settings for each row execute function public.set_updated_at();
  end if;
end;
$$;

revoke all on function public.simulate_market_payment(uuid, uuid) from public;
revoke all on function public.confirm_pickup_payment(uuid, uuid) from public;
revoke all on function public.expire_market_reservations(timestamptz) from public;
revoke all on function public.rotate_pickup_token(uuid, uuid, text, text, text, timestamptz) from public;
revoke all on function public.mark_market_notification_read(uuid, uuid) from public;
revoke all on function public.update_order_item_fulfillment(uuid, uuid, text, integer) from public;
revoke all on function public.set_market_setting(uuid, text, jsonb, text) from public;

grant execute on function public.create_market_order(uuid, jsonb, text, text, text, text, text, text, text, timestamptz) to service_role;
grant execute on function public.consume_pickup_token(uuid, text, timestamptz) to service_role;
grant execute on function public.transition_market_order(uuid, uuid, text, text) to service_role;
grant execute on function public.adjust_market_inventory(uuid, uuid, integer, text) to service_role;
grant execute on function public.simulate_market_payment(uuid, uuid) to service_role;
grant execute on function public.confirm_pickup_payment(uuid, uuid) to service_role;
grant execute on function public.expire_market_reservations(timestamptz) to service_role;
grant execute on function public.rotate_pickup_token(uuid, uuid, text, text, text, timestamptz) to service_role;
grant execute on function public.mark_market_notification_read(uuid, uuid) to service_role;
grant execute on function public.update_order_item_fulfillment(uuid, uuid, text, integer) to service_role;
grant execute on function public.set_market_setting(uuid, text, jsonb, text) to service_role;
