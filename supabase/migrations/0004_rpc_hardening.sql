-- Hardening aditivo: serializa pedidos por cliente e explicita grants para o backend server-side.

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

  -- Serializa as operações do mesmo cliente, inclusive retries com a mesma chave.
  perform 1 from public.profiles where id = p_customer_id for update;
  if not found then
    raise exception using message = 'Perfil de cliente não encontrado';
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

grant execute on function public.create_market_order(uuid, jsonb, text, text, text, text, text, text, text, timestamptz) to service_role;
grant execute on function public.consume_pickup_token(uuid, text, timestamptz) to service_role;
grant execute on function public.transition_market_order(uuid, uuid, text, text) to service_role;
grant execute on function public.adjust_market_inventory(uuid, uuid, integer, text) to service_role;
