-- BINGIDATA database. Run once in a NEW Supabase project (SQL Editor, paste all, Run).
-- All money is kept in pesewas (GHS 1.00 = 100), as whole numbers, so nothing is ever rounded wrongly.
-- The browser cannot read or write any of these tables. Only BINGIDATA's own server can.
begin;

create table profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null, full_name text not null default '', phone text not null default '',
  role text not null default 'customer' check (role in ('customer','agent','admin')),
  blocked boolean not null default false,
  balance bigint not null default 0 check (balance >= 0),
  created_at timestamptz not null default now());

create table settings (
  id int primary key default 1 check (id = 1),
  support_phone text not null default '', whatsapp text not null default '',
  notice text not null default '', shop_open boolean not null default true,
  guest_buying boolean not null default true,
  fee_percent numeric(5,2) not null default 0 check (fee_percent between 0 and 10),
  min_topup bigint not null default 500 check (min_topup >= 100),
  supplier_sms boolean not null default true,
  supplier_balance numeric, supplier_note text not null default '', supplier_checked timestamptz);
insert into settings default values;

create table products (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('data','checker','mashup')),
  network text not null, name text not null, detail text not null default '',
  supplier_code text not null, supplier_data jsonb not null default '{}',
  cost bigint not null check (cost >= 0),
  price bigint not null check (price > 0),
  agent_price bigint not null check (agent_price > 0),
  active boolean not null default false, in_stock boolean not null default true,
  sort numeric not null default 0, updated_at timestamptz not null default now(),
  unique (kind, network, supplier_code));

create table payments (
  ref text primary key, user_id uuid references profiles(id) on delete restrict,
  purpose text not null check (purpose in ('topup','order')),
  amount bigint not null check (amount > 0), fee bigint not null default 0 check (fee >= 0),
  email text not null, status text not null default 'waiting' check (status in ('waiting','paid','mismatch','refunded')),
  paid_amount bigint, channel text, created_at timestamptz not null default now(), paid_at timestamptz, checked_at timestamptz);
create index on payments (created_at) where status = 'waiting';
create index on payments (user_id, created_at desc);

create table orders (
  id bigint generated always as identity primary key,
  ref text not null unique, user_id uuid references profiles(id) on delete restrict,
  payment_ref text references payments(ref), batch_key text,
  product_id bigint references products(id) on delete set null,
  kind text not null, network text not null, name text not null,
  supplier_code text not null, supplier_data jsonb not null default '{}',
  phone text not null check (phone ~ '^0[0-9]{9}$'), qty int not null default 1 check (qty between 1 and 20),
  amount bigint not null check (amount > 0), cost bigint not null,
  source text not null default 'web' check (source in ('web','guest','api')),
  status text not null check (status in ('awaiting_payment','queued','sending','check','processing','completed','failed','refund_due','refunded')),
  supplier_ref text, message text not null default '', codes jsonb,
  attempt int not null default 1, next_try timestamptz not null default now(), checked_at timestamptz,
  created_at timestamptz not null default now(), sent_at timestamptz, updated_at timestamptz not null default now(),
  check (user_id is not null or payment_ref is not null));
create index on orders (user_id, id desc);
create index on orders (status, updated_at);
create index on orders (phone, id desc);
create index on orders (supplier_ref);

-- Every movement of wallet money. Rows are only ever added.
create table wallet_entries (
  id bigint generated always as identity primary key,
  user_id uuid not null references profiles(id) on delete restrict,
  amount bigint not null check (amount <> 0), balance_after bigint not null check (balance_after >= 0),
  kind text not null check (kind in ('topup','order','refund','adjust')),
  order_id bigint references orders(id), payment_ref text references payments(ref),
  note text not null default '', by_admin uuid references profiles(id),
  created_at timestamptz not null default now());
create index on wallet_entries (user_id, id desc);
create unique index one_topup_per_payment on wallet_entries (payment_ref) where kind = 'topup';
create unique index one_refund_per_order on wallet_entries (order_id) where kind = 'refund';
create unique index one_charge_per_order on wallet_entries (order_id) where kind = 'order';

-- Stops the same press of "Buy" being charged twice.
create table order_batches (user_id uuid not null references profiles(id), key text not null,
  created_at timestamptz not null default now(), primary key (user_id, key));

create table api_keys (
  id bigint generated always as identity primary key, user_id uuid not null references profiles(id) on delete cascade,
  name text not null, hash text not null unique, hint text not null,
  created_at timestamptz not null default now(), last_used timestamptz, stopped boolean not null default false);

create function new_ref(p text) returns text language sql volatile set search_path = public as
$$ select p || upper(substr(replace(gen_random_uuid()::text,'-',''),1,12)) $$;

create function on_new_user() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into profiles(id,email,full_name,phone) values (new.id, coalesce(new.email,''),
    left(coalesce(new.raw_user_meta_data->>'full_name',''),80), left(coalesce(new.raw_user_meta_data->>'phone',''),20));
  return new;
end $$;
create trigger bingidata_new_user after insert on auth.users for each row execute function on_new_user();

create function move_money(p_user uuid, p_amount bigint, p_kind text, p_order bigint, p_payment text, p_note text, p_admin uuid)
returns bigint language plpgsql set search_path = public as $$
declare b bigint;
begin
  update profiles set balance = balance + p_amount where id = p_user and balance + p_amount >= 0 returning balance into b;
  if b is null then raise exception 'NOT_ENOUGH_MONEY'; end if;
  insert into wallet_entries(user_id,amount,balance_after,kind,order_id,payment_ref,note,by_admin)
  values (p_user,p_amount,b,p_kind,p_order,p_payment,coalesce(p_note,''),p_admin);
  return b;
end $$;

-- Buy with the wallet. p_items: [{"product_id":1,"phone":"0240000000","qty":1}, ...]. All or nothing.
create function buy_with_wallet(p_user uuid, p_items jsonb, p_key text, p_source text)
returns setof orders language plpgsql set search_path = public as $$
declare u profiles; it jsonb; p products; o orders; n int; q int;
begin
  select * into u from profiles where id = p_user for update;
  if u.id is null or u.blocked then raise exception 'ACCOUNT_BLOCKED'; end if;
  if coalesce(length(p_key),0) not between 8 and 100 then raise exception 'BAD_KEY'; end if;
  if exists (select 1 from order_batches where user_id = p_user and key = p_key) then
    return query select * from orders where user_id = p_user and batch_key = p_key order by id; return;
  end if;
  if not (select shop_open from settings) then raise exception 'SHOP_CLOSED'; end if;
  n := jsonb_array_length(p_items);
  if n not between 1 and 100 then raise exception 'BAD_ITEMS'; end if;
  insert into order_batches(user_id,key) values (p_user,p_key);
  for it in select * from jsonb_array_elements(p_items) loop
    select * into p from products where id = (it->>'product_id')::bigint and active and in_stock
      and case when u.role in ('agent','admin') then agent_price else price end >= cost;
    if p.id is null then raise exception 'NOT_AVAILABLE'; end if;
    q := case when p.kind = 'checker' then coalesce((it->>'qty')::int,1) else 1 end;
    insert into orders(ref,user_id,batch_key,product_id,kind,network,name,supplier_code,supplier_data,phone,qty,amount,cost,source,status)
    values (new_ref('BD'),p_user,p_key,p.id,p.kind,p.network,p.name,p.supplier_code,p.supplier_data,it->>'phone',q,
      q * case when u.role in ('agent','admin') then p.agent_price else p.price end, q * p.cost, p_source,'queued') returning * into o;
    perform move_money(p_user, -o.amount, 'order', o.id, null, o.name || ' for ' || o.phone, null);
  end loop;
  return query select * from orders where user_id = p_user and batch_key = p_key order by id;
end $$;

create function fee_on(p_amount bigint) returns bigint language sql stable set search_path = public as
$$ select ceil(p_amount * fee_percent / 100)::bigint from settings $$;

create function start_topup(p_user uuid, p_amount bigint) returns payments language plpgsql set search_path = public as $$
declare u profiles; y payments;
begin
  select * into u from profiles where id = p_user;
  if u.id is null or u.blocked then raise exception 'ACCOUNT_BLOCKED'; end if;
  if p_amount < (select min_topup from settings) or p_amount > 1000000 then raise exception 'BAD_AMOUNT'; end if;
  insert into payments(ref,user_id,purpose,amount,fee,email) values (new_ref('BDT'),p_user,'topup',p_amount,fee_on(p_amount),u.email) returning * into y;
  return y;
end $$;

create function start_guest_order(p_product bigint, p_phone text, p_qty int, p_email text) returns payments
language plpgsql set search_path = public as $$
declare p products; y payments; q int; s settings;
begin
  select * into s from settings;
  if not s.shop_open then raise exception 'SHOP_CLOSED'; end if;
  if not s.guest_buying then raise exception 'SIGN_IN_FIRST'; end if;
  select * into p from products where id = p_product and active and in_stock and price >= cost;
  if p.id is null then raise exception 'NOT_AVAILABLE'; end if;
  q := case when p.kind = 'checker' then coalesce(p_qty,1) else 1 end;
  if q not between 1 and 20 then raise exception 'BAD_ITEMS'; end if;
  insert into payments(ref,purpose,amount,fee,email) values (new_ref('BDG'),'order',p.price*q,fee_on(p.price*q),p_email) returning * into y;
  insert into orders(ref,payment_ref,product_id,kind,network,name,supplier_code,supplier_data,phone,qty,amount,cost,source,status)
  values (new_ref('BD'),y.ref,p.id,p.kind,p.network,p.name,p.supplier_code,p.supplier_data,p_phone,q,p.price*q,p.cost*q,'guest','awaiting_payment');
  return y;
end $$;

-- Called only after the server has asked Paystack itself. Safe to call many times for one payment.
create function confirm_payment(p_ref text, p_paid bigint, p_currency text, p_channel text) returns payments
language plpgsql set search_path = public as $$
declare y payments;
begin
  select * into y from payments where ref = p_ref for update;
  if y.ref is null then raise exception 'NO_SUCH_PAYMENT'; end if;
  if y.status <> 'waiting' then return y; end if;
  update payments set paid_amount = p_paid, channel = p_channel, paid_at = now(),
    status = case when p_currency = 'GHS' and p_paid >= y.amount + y.fee then 'paid' else 'mismatch' end
    where ref = p_ref returning * into y;
  if y.status = 'paid' then
    if y.purpose = 'topup' then perform move_money(y.user_id, y.amount, 'topup', null, y.ref, 'Wallet top-up', null);
    else update orders set status = 'queued', updated_at = now() where payment_ref = y.ref and status = 'awaiting_payment'; end if;
  end if;
  return y;
end $$;

-- Hands queued orders to one sender only, so an order can never be sent to the supplier twice.
create function claim_orders(p_limit int, p_ids bigint[] default null) returns setof orders
language sql set search_path = public as $$
  update orders set status = 'sending', sent_at = now(), updated_at = now() where id in (
    select id from orders where status = 'queued' and kind <> 'mashup' and next_try <= now() and (p_ids is null or id = any(p_ids))
    order by id limit p_limit for update skip locked) returning * $$;

-- An order whose sending never finished may or may not have reached the supplier: a person or a status check decides.
create function park_lost_orders() returns int language plpgsql set search_path = public as $$
declare n int;
begin
  update orders set status = 'check', message = 'No answer from the supplier yet', updated_at = now()
  where status = 'sending' and updated_at < now() - interval '3 minutes';
  get diagnostics n = row_count; return n;
end $$;

create function fail_order(p_id bigint, p_message text, p_admin uuid default null) returns orders
language plpgsql set search_path = public as $$
declare o orders;
begin
  select * into o from orders where id = p_id for update;
  if o.id is null then raise exception 'NO_SUCH_ORDER'; end if;
  if o.status in ('awaiting_payment','refund_due','refunded') then return o; end if;
  if o.status = 'completed' and p_admin is null then return o; end if;
  if o.status = 'sending' and p_admin is not null then raise exception 'BEING_SENT'; end if;
  if o.user_id is not null then
    perform move_money(o.user_id, o.amount, 'refund', o.id, null, 'Refund: ' || o.name || ' for ' || o.phone, p_admin);
  end if;
  update orders set status = case when o.user_id is null then 'refund_due' else 'refunded' end,
    message = left(coalesce(p_message,''),300), updated_at = now() where id = p_id returning * into o;
  return o;
end $$;

create function update_order(p_id bigint, p_status text, p_supplier_ref text, p_message text, p_codes jsonb, p_cost bigint default null) returns orders
language plpgsql set search_path = public as $$
declare o orders;
begin
  if p_status = 'failed' then return fail_order(p_id, p_message); end if;
  if p_status not in ('processing','completed','check','queued') then raise exception 'BAD_STATUS'; end if;
  update orders set status = p_status, supplier_ref = coalesce(p_supplier_ref, supplier_ref),
    message = left(coalesce(p_message,''),300), codes = coalesce(p_codes, codes), cost = coalesce(p_cost, cost), updated_at = now(),
    attempt = attempt + case when p_status = 'queued' then 1 else 0 end,
    next_try = case when p_status = 'queued' then now() + interval '2 minutes' else next_try end
  where id = p_id and status in ('sending','check','processing') returning * into o;
  if o.id is null then select * into o from orders where id = p_id; end if;
  return o;
end $$;

create function adjust_wallet(p_admin uuid, p_user uuid, p_amount bigint, p_note text) returns bigint
language plpgsql set search_path = public as $$
begin
  if not exists (select 1 from profiles where id = p_admin and role = 'admin' and not blocked) then raise exception 'NOT_ALLOWED'; end if;
  if coalesce(trim(p_note),'') = '' then raise exception 'NOTE_NEEDED'; end if;
  return move_money(p_user, p_amount, 'adjust', null, null, p_note, p_admin);
end $$;

create function sales_summary(p_from timestamptz, p_to timestamptz) returns table (kind text, network text, orders bigint, sales bigint, profit bigint)
language sql stable set search_path = public as $$
  select kind, network, count(*), sum(amount)::bigint, sum(amount-cost)::bigint from orders
  where created_at >= p_from and created_at < p_to and status in ('queued','sending','check','processing','completed') group by 1,2 order by 4 desc $$;

-- ---------- What the server asks for ----------
create function money_rules() returns jsonb language sql stable set search_path = public as
$$ select jsonb_build_object('support_phone',support_phone,'whatsapp',whatsapp,'notice',notice,'shop_open',shop_open,
   'guest_buying',guest_buying,'fee_percent',fee_percent,'min_topup',min_topup) from settings $$;

create function shop(p_user uuid default null) returns jsonb language sql stable set search_path = public as $$
  with me as (select coalesce((select role in ('agent','admin') from profiles where id = p_user),false) a)
  select jsonb_build_object('settings', money_rules(), 'products', coalesce((select jsonb_agg(jsonb_build_object(
    'id',id,'kind',kind,'network',network,'name',name,'detail',detail,'price',case when a then agent_price else price end) order by kind,network,sort,id)
    from products, me where active and in_stock and case when a then agent_price else price end >= cost),'[]')) $$;

create function whoami(p_user uuid) returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object('id',id,'email',email,'full_name',full_name,'phone',phone,'role',role,'blocked',blocked,'balance',balance) from profiles where id = p_user $$;

create function save_me(p_user uuid, p_name text, p_phone text) returns jsonb language plpgsql set search_path = public as $$
begin update profiles set full_name = left(trim(p_name),80), phone = left(trim(p_phone),20) where id = p_user; return whoami(p_user); end $$;

-- What a buyer may see of an order: never our cost or the supplier's details.
create function order_view(o orders) returns jsonb language sql immutable set search_path = public as $$
  select jsonb_build_object('id',o.id,'ref',o.ref,'kind',o.kind,'network',o.network,'name',o.name,'phone',o.phone,'qty',o.qty,'amount',o.amount,
    'status',case when o.status in ('sending','check') then 'processing' else o.status end,
    'codes',case when o.status = 'completed' then o.codes end,'created_at',o.created_at,'updated_at',o.updated_at) $$;

create function my_orders(p_user uuid, p_before bigint default null, p_q text default '') returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(order_view(x::orders) order by x.id desc),'[]') from (select * from orders where user_id = p_user
    and (p_before is null or id < p_before) and (p_q = '' or position(upper(p_q) in ref) > 0 or position(p_q in phone) > 0) order by id desc limit 30) x $$;
create function my_order(p_user uuid, p_ref text) returns jsonb language sql stable set search_path = public as
$$ select order_view(o) from orders o where user_id = p_user and ref = upper(p_ref) $$;
create function my_wallet(p_user uuid, p_before bigint default null) returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.id desc),'[]') from (select id,amount,balance_after,kind,note,created_at from wallet_entries
    where user_id = p_user and (p_before is null or id < p_before) order by id desc limit 30) x $$;

-- A visitor without an account needs BOTH the reference and the phone number.
create function track_order(p_ref text, p_phone text) returns jsonb language sql stable set search_path = public as
$$ select order_view(o) from orders o where (ref = upper(trim(p_ref)) or payment_ref = upper(trim(p_ref))) and phone = p_phone limit 1 $$;
create function payment_view(p_ref text) returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object('ref',y.ref,'purpose',y.purpose,'status',y.status,'amount',y.amount,'fee',y.fee,'user_id',y.user_id,
    'order',(select order_view(o) from orders o where o.payment_ref = y.ref)) from payments y where y.ref = p_ref $$;

create function cancel_queued(p_user uuid, p_ref text) returns jsonb language plpgsql set search_path = public as $$
declare o orders;
begin
  select * into o from orders where user_id = p_user and ref = p_ref for update;
  if o.id is null then raise exception 'NO_SUCH_ORDER'; end if;
  if o.status = 'queued' then o := fail_order(o.id,'Cancelled by the customer'); return jsonb_build_object('done',true); end if;
  return jsonb_build_object('done',false,'id',o.id,'status',o.status,'kind',o.kind,'supplier_ref',o.supplier_ref);
end $$;

create function use_api_key(p_hash text) returns uuid language sql set search_path = public as $$
  update api_keys k set last_used = now() from profiles p where k.hash = p_hash and not k.stopped and p.id = k.user_id
    and not p.blocked and p.role in ('agent','admin') returning k.user_id $$;
create function my_keys(p_user uuid) returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'hint',hint,'created_at',created_at,'last_used',last_used) order by id desc),'[]') from api_keys where user_id = p_user and not stopped $$;
create function add_key(p_user uuid, p_name text, p_hash text, p_hint text) returns void language plpgsql set search_path = public as $$
begin
  if not exists (select 1 from profiles where id = p_user and role in ('agent','admin') and not blocked) then raise exception 'AGENTS_ONLY'; end if;
  if (select count(*) from api_keys where user_id = p_user and not stopped) >= 5 then raise exception 'TOO_MANY_KEYS'; end if;
  insert into api_keys(user_id,name,hash,hint) values (p_user,left(coalesce(nullif(trim(p_name),''),'My key'),40),p_hash,p_hint);
end $$;
create function stop_key(p_user uuid, p_id bigint) returns void language sql set search_path = public as
$$ update api_keys set stopped = true where id = p_id and user_id = p_user $$;

-- ---------- Work done every minute ----------
create function take_open_orders(p_limit int) returns setof orders language sql set search_path = public as $$
  update orders set checked_at = now() where id in (select id from orders where kind <> 'mashup'
    and ((status = 'processing' and supplier_ref is not null) or (status = 'check' and updated_at < now() - interval '2 minutes' and sent_at > now() - interval '20 hours'))
    and (checked_at is null or checked_at < now() - case when created_at > now() - interval '1 hour' then interval '1 minute' else interval '5 minutes' end)
    order by checked_at nulls first limit p_limit for update skip locked) returning * $$;
create function take_open_payments(p_limit int) returns setof payments language sql set search_path = public as $$
  update payments set checked_at = now() where ref in (select ref from payments where status = 'waiting' and created_at < now() - interval '2 minutes'
    and created_at > now() - interval '24 hours' and (checked_at is null or checked_at < now() - greatest(interval '3 minutes', (now() - created_at) / 4))
    order by checked_at nulls first limit p_limit for update skip locked) returning * $$;
create function order_by_supplier_ref(p_ref text) returns setof orders language sql set search_path = public as $$
  update orders set checked_at = now() where id = (select id from orders where supplier_ref = p_ref and status = 'processing' limit 1)
    and (checked_at is null or checked_at < now() - interval '5 seconds') returning * $$;
create function note_supplier(p_balance numeric, p_note text) returns void language sql set search_path = public as
$$ update settings set supplier_balance = coalesce(p_balance, supplier_balance), supplier_note = coalesce(p_note,''), supplier_checked = now() $$;

-- Brings in the supplier's list. New products start switched off, at cost, until the administrator prices them.
create function sync_products(p_kind text, p_items jsonb) returns int language plpgsql set search_path = public as $$
declare n int;
begin
  if jsonb_array_length(p_items) = 0 then return 0; end if;
  insert into products(kind,network,name,detail,supplier_code,cost,price,agent_price,in_stock,sort)
  select p_kind, i->>'network', i->>'name', coalesce(i->>'detail',''), i->>'code', (i->>'cost')::bigint, greatest((i->>'cost')::bigint,1), greatest((i->>'cost')::bigint,1),
    coalesce((i->>'in_stock')::boolean,true), coalesce((i->>'sort')::numeric,0) from jsonb_array_elements(p_items) i
  on conflict (kind,network,supplier_code) do update set cost = excluded.cost, in_stock = excluded.in_stock, updated_at = now();
  get diagnostics n = row_count;
  update products set in_stock = false where kind = p_kind and not exists
    (select 1 from jsonb_array_elements(p_items) i where i->>'network' = network and i->>'code' = supplier_code);
  return n;
end $$;

-- ---------- Administrator ----------
create function admin_check(p_admin uuid) returns void language plpgsql stable set search_path = public as $$
begin if not exists (select 1 from profiles where id = p_admin and role = 'admin' and not blocked) then raise exception 'NOT_ALLOWED'; end if; end $$;

create function admin_home(p_admin uuid, p_from timestamptz, p_to timestamptz) returns jsonb language plpgsql stable set search_path = public as $$
begin perform admin_check(p_admin); return jsonb_build_object(
  'sales', coalesce((select jsonb_agg(to_jsonb(s)) from sales_summary(p_from,p_to) s),'[]'),
  'by_hand',(select count(*) from orders where kind='mashup' and status='queued'),
  'unsure',(select count(*) from orders where status='check'), 'waiting',(select count(*) from orders where status='queued' and kind<>'mashup'),
  'refund_due',(select count(*) from orders where status='refund_due'), 'mismatch',(select count(*) from payments where status='mismatch'),
  'losing',(select count(*) from products where active and (price < cost or agent_price < cost)),
  'customers',(select count(*) from profiles where role<>'admin'), 'held',(select coalesce(sum(balance),0) from profiles where role<>'admin'),
  'supplier',(select jsonb_build_object('balance',supplier_balance,'note',supplier_note,'checked',supplier_checked) from settings)); end $$;

create function admin_orders(p_admin uuid, p_filter text, p_q text, p_before bigint default null) returns jsonb language plpgsql stable set search_path = public as $$
begin perform admin_check(p_admin); return (select coalesce(jsonb_agg(to_jsonb(x) order by x.id desc),'[]') from (
  select o.id,o.ref,o.kind,o.network,o.name,o.phone,o.qty,o.amount,o.cost,o.status,o.message,o.supplier_ref,o.source,o.created_at,o.updated_at,o.codes,
    coalesce(p.full_name,'Guest') buyer, coalesce(p.email,y.email) email
  from orders o left join profiles p on p.id=o.user_id left join payments y on y.ref=o.payment_ref
  where o.status <> 'awaiting_payment' and (p_before is null or o.id < p_before)
    and case p_filter when 'attention' then o.status in ('check','refund_due') or (o.kind='mashup' and o.status='queued') when 'all' then true else o.status = p_filter end
    and (p_q='' or position(upper(p_q) in o.ref)>0 or position(p_q in o.phone)>0 or position(lower(p_q) in lower(coalesce(p.email,y.email,'')))>0)
  order by o.id desc limit 40) x); end $$;

create function admin_finish(p_admin uuid, p_id bigint) returns void language plpgsql set search_path = public as $$
begin perform admin_check(p_admin);
  update orders set status='completed', message='Marked delivered by the administrator', updated_at=now()
  where id=p_id and (status in ('check','processing') or (kind='mashup' and status='queued'));
  if not found then raise exception 'NOT_POSSIBLE'; end if; end $$;
create function admin_refund(p_admin uuid, p_id bigint, p_why text) returns jsonb language plpgsql set search_path = public as $$
begin perform admin_check(p_admin); return to_jsonb(fail_order(p_id, coalesce(nullif(trim(p_why),''),'Refunded by the administrator'), p_admin)); end $$;

create function admin_products(p_admin uuid) returns jsonb language plpgsql stable set search_path = public as $$
begin perform admin_check(p_admin); return (select coalesce(jsonb_agg(to_jsonb(p) order by kind,network,sort,id),'[]') from products p); end $$;
create function admin_save_product(p_admin uuid, p jsonb) returns void language plpgsql set search_path = public as $$
begin perform admin_check(p_admin);
  if p->>'id' is null then
    if p->>'kind' is distinct from 'mashup' then raise exception 'NOT_POSSIBLE'; end if;
    insert into products(kind,network,name,detail,supplier_code,cost,price,agent_price,active,sort) values ('mashup',p->>'network',trim(p->>'name'),coalesce(p->>'detail',''),
      new_ref('M'),(p->>'cost')::bigint,(p->>'price')::bigint,(p->>'agent_price')::bigint,coalesce((p->>'active')::boolean,true),(p->>'price')::bigint);
  else update products set price=(p->>'price')::bigint, agent_price=(p->>'agent_price')::bigint, active=(p->>'active')::boolean,
      name = coalesce(nullif(trim(p->>'name'),''),name), detail = coalesce(p->>'detail',detail),
      cost = case when kind='mashup' then coalesce((p->>'cost')::bigint,cost) else cost end, updated_at=now() where id=(p->>'id')::bigint; end if; end $$;
create function admin_delete_mashup(p_admin uuid, p_id bigint) returns void language plpgsql set search_path = public as $$
begin perform admin_check(p_admin); delete from products where id=p_id and kind='mashup'; end $$;
-- Prices a whole list at once: cost + percent, rounded up to the next 10 pesewas.
create function admin_price_all(p_admin uuid, p_kind text, p_network text, p_percent numeric, p_agent_percent numeric, p_on boolean) returns int language plpgsql set search_path = public as $$
declare n int;
begin perform admin_check(p_admin);
  if p_percent not between 0 and 300 or p_agent_percent not between 0 and 300 then raise exception 'BAD_AMOUNT'; end if;
  update products set price = greatest(10,ceil(cost*(1+p_percent/100)/10)*10), agent_price = greatest(10,ceil(cost*(1+p_agent_percent/100)/10)*10),
    active = active or p_on, updated_at = now() where kind=p_kind and (p_network='' or network=p_network) and cost > 0;
  get diagnostics n = row_count; return n; end $$;

create function admin_customers(p_admin uuid, p_q text) returns jsonb language plpgsql stable set search_path = public as $$
begin perform admin_check(p_admin); return (select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (select p.id,p.email,p.full_name,p.phone,p.role,p.blocked,p.balance,p.created_at,
  (select count(*) from orders o where o.user_id=p.id) orders from profiles p where p_q='' or position(lower(p_q) in lower(p.email||' '||p.full_name||' '||p.phone))>0
  order by p.created_at desc limit 50) x); end $$;
create function admin_set_customer(p_admin uuid, p_id uuid, p_role text, p_blocked boolean) returns void language plpgsql set search_path = public as $$
begin perform admin_check(p_admin); if p_id = p_admin then raise exception 'NOT_YOURSELF'; end if;
  update profiles set role=p_role, blocked=p_blocked where id=p_id; end $$;
create function admin_wallet(p_admin uuid, p_id uuid) returns jsonb language plpgsql stable set search_path = public as $$
begin perform admin_check(p_admin); return my_wallet(p_id); end $$;

create function admin_payments(p_admin uuid) returns jsonb language plpgsql stable set search_path = public as $$
begin perform admin_check(p_admin); return (select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (select y.*, o.ref order_ref, o.status order_status from payments y left join orders o on o.payment_ref=y.ref
  where y.status='mismatch' or o.status='refund_due' order by y.created_at desc limit 50) x); end $$;
-- Marks the money as going back BEFORE Paystack is asked, so two presses cannot refund twice. Undone if Paystack says no.
create function admin_payment_refund(p_admin uuid, p_ref text, p_undo boolean) returns jsonb language plpgsql set search_path = public as $$
declare y payments; o orders;
begin perform admin_check(p_admin);
  select * into y from payments where ref=p_ref for update; select * into o from orders where payment_ref=p_ref for update;
  if p_undo then
    if y.status='refunded' then update payments set status=case when o.status='refunded' then 'paid' else 'mismatch' end where ref=p_ref;
      update orders set status='refund_due' where payment_ref=p_ref and status='refunded'; end if;
    return null; end if;
  if not (y.status='mismatch' or (y.status='paid' and o.status='refund_due')) then raise exception 'NOT_POSSIBLE'; end if;
  update payments set status='refunded' where ref=p_ref;
  update orders set status='refunded', updated_at=now() where payment_ref=p_ref and status='refund_due';
  return to_jsonb(y); end $$;

create function admin_settings(p_admin uuid) returns jsonb language plpgsql stable set search_path = public as $$
begin perform admin_check(p_admin); return (select money_rules() || jsonb_build_object('supplier_sms',supplier_sms) from settings); end $$;
create function admin_save_settings(p_admin uuid, p jsonb) returns void language plpgsql set search_path = public as $$
begin perform admin_check(p_admin); update settings set support_phone=left(p->>'support_phone',20), whatsapp=left(p->>'whatsapp',20), notice=left(p->>'notice',300),
  shop_open=(p->>'shop_open')::boolean, guest_buying=(p->>'guest_buying')::boolean, fee_percent=(p->>'fee_percent')::numeric,
  min_topup=(p->>'min_topup')::bigint, supplier_sms=(p->>'supplier_sms')::boolean; end $$;
create function wants_sms() returns boolean language sql stable set search_path = public as $$ select supplier_sms from settings $$;

create function make_admin(p_email text) returns text language plpgsql set search_path = public as $$
begin
  update profiles set role = 'admin' where lower(email) = lower(trim(p_email));
  if not found then return 'No account has that email yet. Create the account in the app first.'; end if;
  return 'Done. That account is now the BINGIDATA administrator.';
end $$;

-- Lock everything: signed-in and signed-out browsers get nothing directly.
do $$ declare t record; begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t.tablename);
    execute format('revoke all on public.%I from anon, authenticated', t.tablename);
    execute format('grant all on public.%I to service_role', t.tablename);
  end loop; end $$;
revoke all on all functions in schema public from public, anon, authenticated;
grant execute on all functions in schema public to service_role;
grant usage on all sequences in schema public to service_role;
commit;
