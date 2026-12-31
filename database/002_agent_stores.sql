-- BINGIDATA: agents' own stores, subagents, earnings and payouts.
-- Run once, AFTER 001_setup.sql. It deletes nothing.
begin;
alter table profiles drop constraint profiles_role_check;
alter table profiles add constraint profiles_role_check check (role in ('customer','subagent','agent','admin')),
  add column parent_id uuid references profiles(id),
  add column earnings bigint not null default 0,   -- may go below 0 only when a delivered order is refunded after a payout
  add constraint subagent_has_agent check ((role = 'subagent') = (parent_id is not null));
create index on profiles (parent_id);
alter table settings add column min_payout bigint not null default 2000 check (min_payout >= 100);
alter table wallet_entries drop constraint wallet_entries_kind_check;
alter table wallet_entries add constraint wallet_entries_kind_check check (kind in ('topup','order','refund','adjust','earnings'));

create table stores (
  user_id uuid primary key references profiles(id) on delete cascade,
  slug text not null unique check (slug ~ '^[a-z0-9](-?[a-z0-9]){2,29}$'),
  name text not null check (length(name) between 3 and 40),
  whatsapp text not null default '', notice text not null default '', open boolean not null default true,
  invite text not null unique default lower(new_ref('')), created_at timestamptz not null default now());

create table seller_prices (
  user_id uuid not null references profiles(id) on delete cascade, product_id bigint not null references products(id) on delete cascade,
  store_price bigint check (store_price > 0), sub_price bigint check (sub_price > 0), primary key (user_id, product_id));

alter table orders add column store_id uuid references profiles(id), add column seller_profit bigint not null default 0 check (seller_profit >= 0),
  add column parent_id uuid references profiles(id), add column parent_profit bigint not null default 0 check (parent_profit >= 0);
create index on orders (store_id, id desc);

create table payouts (
  id bigint generated always as identity primary key, user_id uuid not null references profiles(id), amount bigint not null check (amount > 0),
  phone text not null check (phone ~ '^0[0-9]{9}$'), account_name text not null check (length(account_name) between 3 and 80),
  status text not null default 'asked' check (status in ('asked','paid','refused')), note text not null default '',
  created_at timestamptz not null default now(), done_at timestamptz, done_by uuid references profiles(id));
create index on payouts (status, id);

-- Every movement of earnings. Rows are only ever added.
create table earning_entries (
  id bigint generated always as identity primary key, user_id uuid not null references profiles(id), amount bigint not null check (amount <> 0),
  balance_after bigint not null, kind text not null check (kind in ('store','team','back','payout','returned','wallet')),
  order_id bigint references orders(id), payout_id bigint references payouts(id), note text not null default '', created_at timestamptz not null default now());
create index on earning_entries (user_id, id desc);

create function move_earnings(p_user uuid, p_amount bigint, p_kind text, p_order bigint, p_payout bigint, p_note text) returns void
language plpgsql set search_path = public as $$
declare b bigint;
begin
  if p_amount = 0 then return; end if;
  update profiles set earnings = earnings + p_amount where id = p_user returning earnings into b;
  insert into earning_entries(user_id,amount,balance_after,kind,order_id,payout_id,note) values (p_user,p_amount,b,p_kind,p_order,p_payout,coalesce(p_note,''));
end $$;

-- ---------- Prices ----------
-- What a subagent pays: their agent's own choice, or halfway between the agent price and the public price. Never below the agent price.
create function sub_price_of(p_agent uuid, p products) returns bigint language sql stable set search_path = public as $$
  select greatest(p.agent_price, coalesce((select sub_price from seller_prices where user_id = p_agent and product_id = p.id),
    ceil((p.agent_price + greatest(p.price,p.agent_price)) / 20.0)::bigint * 10)) $$;
create function buy_price(u profiles, p products) returns bigint language sql stable set search_path = public as $$
  select case u.role when 'customer' then p.price when 'subagent' then sub_price_of(u.parent_id, p) else p.agent_price end $$;
-- What a store's customers pay. If our price goes up past an old store price, the store price goes up with it, so nobody sells at a loss.
create function store_price_of(u profiles, p products) returns bigint language sql stable set search_path = public as $$
  select greatest(buy_price(u,p), coalesce((select store_price from seller_prices where user_id = u.id and product_id = p.id), p.price)) $$;
create function on_sale(p products) returns boolean language sql immutable as $$ select p.active and p.in_stock $$;
create function live_parent(u profiles) returns uuid language sql stable set search_path = public as
$$ select id from profiles where id = u.parent_id and role = 'agent' and not blocked $$;

create or replace function shop(p_user uuid default null) returns jsonb language plpgsql stable set search_path = public as $$
declare u profiles;
begin
  select * into u from profiles where id = p_user; if u.id is null then u.role := 'customer'; end if;
  return jsonb_build_object('settings', money_rules(), 'products', coalesce((select jsonb_agg(jsonb_build_object(
    'id',p.id,'kind',p.kind,'network',p.network,'name',p.name,'detail',p.detail,'price',buy_price(u,p)) order by p.kind,p.network,p.sort,p.id)
    from products p where on_sale(p) and buy_price(u,p) >= p.cost),'[]'));
end $$;

create or replace function buy_with_wallet(p_user uuid, p_items jsonb, p_key text, p_source text)
returns setof orders language plpgsql set search_path = public as $$
declare u profiles; it jsonb; p products; o orders; n int; q int; pay bigint; boss uuid;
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
  boss := live_parent(u);
  insert into order_batches(user_id,key) values (p_user,p_key);
  for it in select * from jsonb_array_elements(p_items) loop
    select * into p from products x where id = (it->>'product_id')::bigint and on_sale(x);
    if p.id is null then raise exception 'NOT_AVAILABLE'; end if;
    pay := buy_price(u,p); if pay < p.cost then raise exception 'NOT_AVAILABLE'; end if;
    q := case when p.kind = 'checker' then coalesce((it->>'qty')::int,1) else 1 end;
    insert into orders(ref,user_id,batch_key,product_id,kind,network,name,supplier_code,supplier_data,phone,qty,amount,cost,source,status,parent_id,parent_profit)
    values (new_ref('BD'),p_user,p_key,p.id,p.kind,p.network,p.name,p.supplier_code,p.supplier_data,it->>'phone',q,q*pay,q*p.cost,p_source,'queued',
      boss, case when boss is null then 0 else q*(pay-p.agent_price) end) returning * into o;
    perform move_money(p_user, -o.amount, 'order', o.id, null, o.name || ' for ' || o.phone, null);
  end loop;
  return query select * from orders where user_id = p_user and batch_key = p_key order by id;
end $$;

-- ---------- The store that customers open ----------
create function live_store(p_slug text) returns profiles language sql stable set search_path = public as $$
  select p from profiles p join stores s on s.user_id = p.id where s.slug = lower(p_slug) and s.open and not p.blocked and p.role in ('agent','subagent') $$;
create function store_view(p_slug text) returns jsonb language plpgsql stable set search_path = public as $$
declare u profiles; s stores;
begin
  u := live_store(p_slug); if u.id is null then raise exception 'NO_STORE'; end if;
  select * into s from stores where user_id = u.id;
  return jsonb_build_object('store',jsonb_build_object('slug',s.slug,'name',s.name),
    'settings', money_rules() || jsonb_build_object('whatsapp',s.whatsapp,'support_phone','','notice',s.notice,'guest_buying',true),
    'products', coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'kind',p.kind,'network',p.network,'name',p.name,'detail',p.detail,'price',store_price_of(u,p))
      order by p.kind,p.network,p.sort,p.id) from products p where on_sale(p) and p.agent_price >= p.cost),'[]'));
end $$;

create function start_store_order(p_slug text, p_product bigint, p_phone text, p_qty int, p_email text, p_price bigint) returns payments
language plpgsql set search_path = public as $$
declare u profiles; p products; y payments; q int; price bigint; mine bigint; boss uuid;
begin
  if not (select shop_open from settings) then raise exception 'SHOP_CLOSED'; end if;
  u := live_store(p_slug); if u.id is null then raise exception 'NO_STORE'; end if;
  select * into p from products x where id = p_product and on_sale(x) and agent_price >= cost;
  if p.id is null then raise exception 'NOT_AVAILABLE'; end if;
  q := case when p.kind = 'checker' then coalesce(p_qty,1) else 1 end;
  if q not between 1 and 20 then raise exception 'BAD_ITEMS'; end if;
  price := store_price_of(u,p); mine := buy_price(u,p); boss := live_parent(u);
  if price is distinct from p_price then raise exception 'PRICE_CHANGED'; end if;
  insert into payments(ref,purpose,amount,fee,email) values (new_ref('BDG'),'order',price*q,fee_on(price*q),p_email) returning * into y;
  insert into orders(ref,payment_ref,product_id,kind,network,name,supplier_code,supplier_data,phone,qty,amount,cost,source,status,store_id,seller_profit,parent_id,parent_profit)
  values (new_ref('BD'),y.ref,p.id,p.kind,p.network,p.name,p.supplier_code,p.supplier_data,p_phone,q,price*q,p.cost*q,'guest','awaiting_payment',
    u.id,(price-mine)*q,boss,case when boss is null then 0 else (mine-p.agent_price)*q end);
  return y;
end $$;

-- Profit is earned when an order is DELIVERED, and taken back if a delivered order is refunded.
create function on_order_status() returns trigger language plpgsql set search_path = public as $$
declare s int := 0;
begin
  if new.status = 'completed' and old.status <> 'completed' then s := 1;
  elsif old.status = 'completed' and new.status in ('refunded','refund_due') then s := -1; end if;
  if s <> 0 then
    if new.store_id is not null then perform move_earnings(new.store_id, s*new.seller_profit, case s when 1 then 'store' else 'back' end, new.id, null, new.name||' for '||new.phone); end if;
    if new.parent_id is not null then perform move_earnings(new.parent_id, s*new.parent_profit, case s when 1 then 'team' else 'back' end, new.id, null, new.name); end if;
  end if;
  return null;
end $$;
create trigger bingidata_profit after update of status on orders for each row execute function on_order_status();

-- ---------- The agent's own pages ----------
create function need_seller(p_user uuid) returns profiles language plpgsql stable set search_path = public as $$
declare u profiles;
begin select * into u from profiles where id = p_user;
  if u.id is null or u.blocked or u.role not in ('agent','subagent') then raise exception 'SELLERS_ONLY'; end if; return u; end $$;

create or replace function whoami(p_user uuid) returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object('id',p.id,'email',p.email,'full_name',p.full_name,'phone',p.phone,'role',p.role,'blocked',p.blocked,'balance',p.balance,'earnings',p.earnings,
    'agent',(select jsonb_build_object('name',coalesce(s.name,b.full_name),'whatsapp',coalesce(s.whatsapp,b.phone)) from profiles b left join stores s on s.user_id=b.id where b.id=p.parent_id)) from profiles p where p.id = p_user $$;

-- Earnings stay theirs even after they stop being an agent or subagent.
create function need_open(p_user uuid) returns void language plpgsql stable set search_path = public as $$
begin if not exists (select 1 from profiles where id = p_user and not blocked) then raise exception 'ACCOUNT_BLOCKED'; end if; end $$;

create function my_store(p_user uuid) returns jsonb language plpgsql stable set search_path = public as $$
declare u profiles := need_seller(p_user);
begin return jsonb_build_object('store',(select to_jsonb(s) - 'user_id' from stores s where user_id=u.id),
  'today',(select jsonb_build_object('orders',count(*),'profit',coalesce(sum(seller_profit),0)) from orders where store_id=u.id and status in ('queued','sending','check','processing','completed') and created_at >= date_trunc('day',now())),
  'on_the_way',(select coalesce(sum(case when store_id=u.id then seller_profit else 0 end + case when parent_id=u.id then parent_profit else 0 end),0)::bigint from orders where (store_id=u.id or parent_id=u.id) and status in ('queued','sending','check','processing')),
  'min_payout',(select min_payout from settings)); end $$;

create function save_store(p_user uuid, p_slug text, p_name text, p_whatsapp text, p_notice text, p_open boolean) returns void language plpgsql set search_path = public as $$
declare u profiles := need_seller(p_user);
begin
  p_slug := lower(trim(p_slug)); p_name := trim(p_name);
  if p_slug !~ '^[a-z0-9](-?[a-z0-9]){2,29}$' or length(p_name) not between 3 and 40 then raise exception 'BAD_STORE_NAME'; end if;
  if regexp_replace(lower(p_name)||' '||p_slug,'[^a-z ]','','g') ~ 'bingi *data|paystack|datamart|official' then raise exception 'NAME_NOT_ALLOWED'; end if;
  if exists (select 1 from stores where slug=p_slug and user_id<>u.id) then raise exception 'NAME_TAKEN'; end if;
  insert into stores(user_id,slug,name,whatsapp,notice,open) values (u.id,p_slug,p_name,left(coalesce(p_whatsapp,''),20),left(coalesce(p_notice,''),200),coalesce(p_open,true))
  on conflict (user_id) do update set slug=excluded.slug,name=excluded.name,whatsapp=excluded.whatsapp,notice=excluded.notice,open=excluded.open;
end $$;
create function new_invite(p_user uuid) returns void language plpgsql set search_path = public as $$
begin perform need_seller(p_user); update stores set invite = lower(new_ref('')) where user_id = p_user; end $$;

create function my_prices(p_user uuid) returns jsonb language plpgsql stable set search_path = public as $$
declare u profiles := need_seller(p_user);
begin return coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'kind',p.kind,'network',p.network,'name',p.name,'mine',buy_price(u,p),'public',p.price,
  'store_price',store_price_of(u,p),'sub_price',case when u.role='agent' then sub_price_of(u.id,p) end) order by p.kind,p.network,p.sort,p.id)
  from products p where on_sale(p) and p.agent_price >= p.cost),'[]'); end $$;
create function save_prices(p_user uuid, p_items jsonb) returns void language plpgsql set search_path = public as $$
declare u profiles := need_seller(p_user); i jsonb; p products; a bigint; b bigint;
begin
  if jsonb_array_length(p_items) > 300 then raise exception 'BAD_ITEMS'; end if;
  for i in select * from jsonb_array_elements(p_items) loop
    select * into p from products where id=(i->>'id')::bigint; continue when p.id is null;
    a := (i->>'store_price')::bigint; b := case when u.role='agent' then (i->>'sub_price')::bigint end;
    if a < buy_price(u,p) or b < p.agent_price then raise exception 'BELOW_YOUR_PRICE'; end if;
    if greatest(a,b) > 10 * greatest(p.price,p.agent_price) then raise exception 'PRICE_TOO_HIGH'; end if;
    insert into seller_prices values (u.id,p.id,a,b) on conflict (user_id,product_id) do update set store_price=excluded.store_price, sub_price=excluded.sub_price;
  end loop; end $$;

create function store_orders(p_user uuid, p_before bigint default null) returns jsonb language plpgsql stable set search_path = public as $$
begin perform need_seller(p_user); return (select coalesce(jsonb_agg(to_jsonb(x) order by x.id desc),'[]') from (
  select id,ref,kind,network,name,phone,qty,amount,seller_profit profit,created_at,case when status in ('sending','check') then 'processing' else status end status
  from orders where store_id=p_user and status<>'awaiting_payment' and (p_before is null or id<p_before) order by id desc limit 30) x); end $$;
create function my_earnings(p_user uuid) returns jsonb language plpgsql stable set search_path = public as $$
begin perform need_open(p_user); return jsonb_build_object('earnings',(select earnings from profiles where id=p_user),
  'entries',(select coalesce(jsonb_agg(to_jsonb(x) order by x.id desc),'[]') from (select id,amount,balance_after,kind,note,created_at from earning_entries where user_id=p_user order by id desc limit 60) x),
  'payouts',(select coalesce(jsonb_agg(to_jsonb(x) order by x.id desc),'[]') from (select id,amount,phone,status,note,created_at,done_at from payouts where user_id=p_user order by id desc limit 20) x)); end $$;

create function ask_payout(p_user uuid, p_amount bigint, p_phone text, p_name text) returns void language plpgsql set search_path = public as $$
declare u profiles; i bigint;
begin
  perform need_open(p_user); select * into u from profiles where id=p_user for update;
  if p_amount < (select min_payout from settings) then raise exception 'BAD_AMOUNT'; end if;
  if p_amount > u.earnings then raise exception 'NOT_ENOUGH_EARNINGS'; end if;
  if length(trim(p_name)) not between 3 and 80 then raise exception 'NAME_NEEDED'; end if;
  insert into payouts(user_id,amount,phone,account_name) values (p_user,p_amount,p_phone,trim(p_name)) returning id into i;
  perform move_earnings(p_user,-p_amount,'payout',null,i,'To '||p_phone);
end $$;
create function earnings_to_wallet(p_user uuid, p_amount bigint) returns void language plpgsql set search_path = public as $$
declare u profiles;
begin
  perform need_open(p_user); select * into u from profiles where id=p_user for update;
  if p_amount < 1 then raise exception 'BAD_AMOUNT'; end if;
  if p_amount > u.earnings then raise exception 'NOT_ENOUGH_EARNINGS'; end if;
  perform move_earnings(p_user,-p_amount,'wallet',null,null,'Moved to your wallet');
  perform move_money(p_user,p_amount,'earnings',null,null,'From your earnings',null);
end $$;

-- ---------- Subagents (one level: a subagent cannot recruit) ----------
create function invite_view(p_code text) returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object('name',s.name) from stores s join profiles p on p.id=s.user_id where s.invite=lower(p_code) and p.role='agent' and not p.blocked $$;
create function join_agent(p_user uuid, p_code text) returns void language plpgsql set search_path = public as $$
declare a uuid; u profiles;
begin
  select s.user_id into a from stores s join profiles p on p.id=s.user_id where s.invite=lower(p_code) and p.role='agent' and not p.blocked;
  if a is null then raise exception 'BAD_INVITE'; end if;
  select * into u from profiles where id=p_user for update;
  if u.blocked then raise exception 'ACCOUNT_BLOCKED'; end if;
  if u.role <> 'customer' then raise exception 'ALREADY_SELLING'; end if;
  update profiles set role='subagent', parent_id=a where id=p_user;
end $$;
create function my_team(p_user uuid) returns jsonb language plpgsql stable set search_path = public as $$
declare u profiles := need_seller(p_user);
begin if u.role<>'agent' then raise exception 'SELLERS_ONLY'; end if;
  return (select coalesce(jsonb_agg(to_jsonb(x) order by x.earned desc, x.full_name),'[]') from (select p.id,p.full_name,p.phone,p.blocked,s.name store,s.slug,
    count(o.id) filter (where o.status='completed') orders, coalesce(sum(o.parent_profit) filter (where o.status='completed'),0)::bigint earned
    from profiles p left join stores s on s.user_id=p.id left join orders o on o.parent_id=u.id and p.id in (o.user_id,o.store_id) where p.parent_id=u.id group by p.id,s.user_id) x); end $$;
create function leave_team(p_agent uuid, p_sub uuid) returns void language plpgsql set search_path = public as $$
begin perform need_seller(p_agent); update profiles set role='customer', parent_id=null where id=p_sub and parent_id=p_agent; if not found then raise exception 'NOT_POSSIBLE'; end if; end $$;

create or replace function use_api_key(p_hash text) returns uuid language sql set search_path = public as $$
  update api_keys k set last_used = now() from profiles p where k.hash = p_hash and not k.stopped and p.id = k.user_id
    and not p.blocked and p.role in ('agent','subagent','admin') returning k.user_id $$;
create or replace function add_key(p_user uuid, p_name text, p_hash text, p_hint text) returns void language plpgsql set search_path = public as $$
begin
  if not exists (select 1 from profiles where id = p_user and role in ('agent','subagent','admin') and not blocked) then raise exception 'AGENTS_ONLY'; end if;
  if (select count(*) from api_keys where user_id = p_user and not stopped) >= 5 then raise exception 'TOO_MANY_KEYS'; end if;
  insert into api_keys(user_id,name,hash,hint) values (p_user,left(coalesce(nullif(trim(p_name),''),'My key'),40),p_hash,p_hint);
end $$;

-- ---------- Administrator ----------
create or replace function sales_summary(p_from timestamptz, p_to timestamptz) returns table (kind text, network text, orders bigint, sales bigint, profit bigint)
language sql stable set search_path = public as $$
  select kind, network, count(*), sum(amount)::bigint, sum(amount-cost-seller_profit-parent_profit)::bigint from orders
  where created_at >= p_from and created_at < p_to and status in ('queued','sending','check','processing','completed') group by 1,2 order by 4 desc $$;
alter function admin_home(uuid,timestamptz,timestamptz) rename to admin_home_1;
create function admin_home(p_admin uuid, p_from timestamptz, p_to timestamptz) returns jsonb language sql stable set search_path = public as $$
  select admin_home_1(p_admin,p_from,p_to) || jsonb_build_object('payouts',(select count(*) from payouts where status='asked'),
    'earnings',(select coalesce(sum(greatest(earnings,0)),0) from profiles)+(select coalesce(sum(amount),0) from payouts where status='asked'),
    'agents',(select count(*) from profiles where role='agent'),'subagents',(select count(*) from profiles where role='subagent'),
    'agent_profit',(select coalesce(sum(seller_profit+parent_profit),0) from orders where created_at>=p_from and created_at<p_to and status in ('queued','sending','check','processing','completed'))) $$;
create or replace function admin_orders(p_admin uuid, p_filter text, p_q text, p_before bigint default null) returns jsonb language plpgsql stable set search_path = public as $$
begin perform admin_check(p_admin); return (select coalesce(jsonb_agg(to_jsonb(x) order by x.id desc),'[]') from (
  select o.id,o.ref,o.kind,o.network,o.name,o.phone,o.qty,o.amount,o.cost,o.status,o.message,o.supplier_ref,o.source,o.created_at,o.updated_at,o.codes,
    o.seller_profit+o.parent_profit agent_profit, s.name store, coalesce(p.full_name,'Guest') buyer, coalesce(p.email,y.email) email
  from orders o left join profiles p on p.id=o.user_id left join payments y on y.ref=o.payment_ref left join stores s on s.user_id=o.store_id
  where o.status <> 'awaiting_payment' and (p_before is null or o.id < p_before)
    and case p_filter when 'attention' then o.status in ('check','refund_due') or (o.kind='mashup' and o.status='queued') when 'all' then true else o.status = p_filter end
    and (p_q='' or position(upper(p_q) in o.ref)>0 or position(p_q in o.phone)>0 or position(lower(p_q) in lower(coalesce(p.email,y.email,'')||' '||coalesce(s.name,'')))>0)
  order by o.id desc limit 40) x); end $$;
create or replace function admin_customers(p_admin uuid, p_q text) returns jsonb language plpgsql stable set search_path = public as $$
begin perform admin_check(p_admin); return (select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (select p.id,p.email,p.full_name,p.phone,p.role,p.blocked,p.balance,p.earnings,p.created_at,
  s.name store,s.slug,b.full_name agent,(select count(*) from profiles c where c.parent_id=p.id) team,(select count(*) from orders o where o.user_id=p.id or o.store_id=p.id) orders
  from profiles p left join stores s on s.user_id=p.id left join profiles b on b.id=p.parent_id where p_q='' or position(lower(p_q) in lower(p.email||' '||p.full_name||' '||p.phone||' '||coalesce(s.name,'')))>0
  order by p.created_at desc limit 50) x); end $$;
create or replace function admin_set_customer(p_admin uuid, p_id uuid, p_role text, p_blocked boolean) returns void language plpgsql set search_path = public as $$
begin perform admin_check(p_admin); if p_id = p_admin then raise exception 'NOT_YOURSELF'; end if;
  if p_role = 'admin' or p_role = 'subagent' and not exists (select 1 from profiles where id=p_id and role='subagent') then raise exception 'NOT_POSSIBLE'; end if;
  update profiles set role=p_role, blocked=p_blocked, parent_id=case when p_role='subagent' then parent_id end where id=p_id; end $$;
create function admin_payouts(p_admin uuid) returns jsonb language plpgsql stable set search_path = public as $$
begin perform admin_check(p_admin); return (select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (select y.id,y.amount,y.phone,y.account_name,y.status,y.note,y.created_at,y.done_at,p.full_name,p.email
  from payouts y join profiles p on p.id=y.user_id order by (y.status='asked') desc, y.id desc limit 60) x); end $$;
create function admin_payout_done(p_admin uuid, p_id bigint, p_paid boolean, p_note text) returns void language plpgsql set search_path = public as $$
declare y payouts;
begin perform admin_check(p_admin); select * into y from payouts where id=p_id for update;
  if y.id is null or y.status<>'asked' then raise exception 'NOT_POSSIBLE'; end if;
  if not p_paid and coalesce(trim(p_note),'')='' then raise exception 'NOTE_NEEDED'; end if;
  update payouts set status=case when p_paid then 'paid' else 'refused' end, note=left(coalesce(p_note,''),200), done_at=now(), done_by=p_admin where id=p_id;
  if not p_paid then perform move_earnings(y.user_id,y.amount,'returned',null,y.id,'Payout not made: '||trim(p_note)); end if; end $$;
create or replace function admin_settings(p_admin uuid) returns jsonb language plpgsql stable set search_path = public as $$
begin perform admin_check(p_admin); return (select money_rules() || jsonb_build_object('supplier_sms',supplier_sms,'min_payout',min_payout) from settings); end $$;
create or replace function admin_save_settings(p_admin uuid, p jsonb) returns void language plpgsql set search_path = public as $$
begin perform admin_check(p_admin); update settings set support_phone=left(p->>'support_phone',20), whatsapp=left(p->>'whatsapp',20), notice=left(p->>'notice',300),
  shop_open=(p->>'shop_open')::boolean, guest_buying=(p->>'guest_buying')::boolean, fee_percent=(p->>'fee_percent')::numeric,
  min_topup=(p->>'min_topup')::bigint, supplier_sms=(p->>'supplier_sms')::boolean, min_payout=coalesce((p->>'min_payout')::bigint,min_payout); end $$;

-- Lock everything again, the new parts included.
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
