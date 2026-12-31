-- BINGIDATA: agents' payouts are sent by Paystack to their mobile money.
-- Run once, AFTER 002_agent_stores.sql. It deletes nothing.
begin;
alter table settings add column payout_fee bigint not null default 100 check (payout_fee between 0 and 1000);
alter table payouts drop constraint payouts_status_check;
alter table payouts add constraint payouts_status_check check (status in ('asked','sending','paid','refused')),
  add column network text check (network in ('MTN','Telecel','AT')),
  add column fee bigint not null default 0 check (fee >= 0 and fee < amount),
  add column ref text unique, add column transfer_code text, add column needs_code boolean not null default false,
  add column sent_at timestamptz, add column checked_at timestamptz;

drop function ask_payout(uuid,bigint,text,text);
create function ask_payout(p_user uuid, p_amount bigint, p_phone text, p_name text, p_network text) returns void language plpgsql set search_path = public as $$
declare u profiles; s settings; i bigint;
begin
  perform need_open(p_user); select * into u from profiles where id=p_user for update; select * into s from settings;
  if p_network is null or p_network not in ('MTN','Telecel','AT') then raise exception 'BAD_NETWORK'; end if;
  -- Paystack's own limits: GHS 10 to GHS 50,000 for one transfer.
  if p_amount < s.min_payout or p_amount - s.payout_fee < 1000 or p_amount > 5000000 then raise exception 'BAD_PAYOUT'; end if;
  if p_amount > u.earnings then raise exception 'NOT_ENOUGH_EARNINGS'; end if;
  if length(trim(p_name)) not between 3 and 80 then raise exception 'NAME_NEEDED'; end if;
  insert into payouts(user_id,amount,fee,phone,account_name,network) values (p_user,p_amount,s.payout_fee,p_phone,trim(p_name),p_network) returning id into i;
  -- One reference for the whole life of a payout. Paystack accepts a reference once, so it can never be paid twice.
  update payouts set ref = 'bdp-'||i||'-'||replace(gen_random_uuid()::text,'-','') where id=i;
  perform move_earnings(p_user,-p_amount,'payout',null,i,'To '||p_phone);
end $$;
-- Requests made before this file: give them a reference. The administrator fills nothing in; without a network they can only be returned.
update payouts set ref = 'bdp-'||id||'-'||replace(gen_random_uuid()::text,'-','') where ref is null;

drop function admin_payout_done(uuid,bigint,boolean,text);
create function admin_payout_refuse(p_admin uuid, p_id bigint, p_note text) returns void language plpgsql set search_path = public as $$
declare y payouts;
begin perform admin_check(p_admin); select * into y from payouts where id=p_id for update;
  if y.id is null or y.status<>'asked' then raise exception 'NOT_POSSIBLE'; end if;
  if coalesce(trim(p_note),'')='' then raise exception 'NOTE_NEEDED'; end if;
  update payouts set status='refused', note=left(trim(p_note),200), done_at=now(), done_by=p_admin where id=p_id;
  perform move_earnings(y.user_id,y.amount,'returned',null,y.id,'Payout not made: '||trim(p_note)); end $$;

-- Only one press can start a payout: the second finds it already 'sending'.
create function admin_payout_start(p_admin uuid, p_id bigint) returns payouts language plpgsql set search_path = public as $$
declare y payouts;
begin perform admin_check(p_admin);
  update payouts set status='sending', note='', needs_code=false, sent_at=now(), checked_at=now(), done_by=p_admin
  where id=p_id and status='asked' and network is not null returning * into y;
  if y.id is null then raise exception 'NOT_POSSIBLE'; end if; return y; end $$;
create function admin_payout_get(p_admin uuid, p_id bigint) returns payouts language plpgsql stable set search_path = public as $$
declare y payouts; begin perform admin_check(p_admin); select * into y from payouts where id=p_id; return y; end $$;

-- What Paystack said. paid / failed are final answers; 'back' means it was never sent, so the administrator can press again.
create function payout_result(p_ref text, p_result text, p_code text, p_needs_code boolean, p_note text) returns void language plpgsql set search_path = public as $$
declare y payouts;
begin
  select * into y from payouts where ref=p_ref for update; if y.id is null then return; end if;
  if p_result='paid' and y.status in ('asked','sending') then update payouts set status='paid', note='', needs_code=false, transfer_code=coalesce(p_code,transfer_code), done_at=now() where id=y.id;
  elsif p_result='failed' and y.status in ('sending','paid') then
    update payouts set status='refused', needs_code=false, note=left(coalesce(p_note,''),200), done_at=now() where id=y.id;
    perform move_earnings(y.user_id,y.amount,'returned',null,y.id,'Payout did not go through');
  elsif p_result='back' and y.status='sending' then update payouts set status='asked', needs_code=false, note=left(coalesce(p_note,''),200) where id=y.id;
  elsif p_result='wait' and y.status='sending' then update payouts set needs_code=coalesce(p_needs_code,false), transfer_code=coalesce(p_code,transfer_code), note=left(coalesce(p_note,''),200) where id=y.id;
  end if; end $$;
create function take_open_payouts(p_limit int) returns setof payouts language sql set search_path = public as $$
  update payouts set checked_at=now() where id in (select id from payouts where status='sending'
    and checked_at < now() - case when sent_at > now() - interval '1 hour' then interval '2 minutes' else interval '30 minutes' end
    order by checked_at limit p_limit for update skip locked) returning * $$;
create function payout_by_ref(p_ref text) returns setof payouts language sql set search_path = public as $$
  update payouts set checked_at=now() where ref=p_ref and status in ('asked','sending','paid') and (checked_at is null or checked_at < now() - interval '5 seconds') returning * $$;

create or replace function admin_payouts(p_admin uuid) returns jsonb language plpgsql stable set search_path = public as $$
begin perform admin_check(p_admin); return (select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (select y.id,y.amount,y.fee,y.phone,y.network,y.account_name,y.status,y.note,y.needs_code,y.ref,y.created_at,y.done_at,p.full_name,p.email
  from payouts y join profiles p on p.id=y.user_id order by (y.status in ('asked','sending')) desc, y.id desc limit 60) x); end $$;
create or replace function my_earnings(p_user uuid) returns jsonb language plpgsql stable set search_path = public as $$
begin perform need_open(p_user); return jsonb_build_object('earnings',(select earnings from profiles where id=p_user),
  'min_payout',(select greatest(min_payout,1000+payout_fee) from settings),'payout_fee',(select payout_fee from settings),
  'entries',(select coalesce(jsonb_agg(to_jsonb(x) order by x.id desc),'[]') from (select id,amount,balance_after,kind,note,created_at from earning_entries where user_id=p_user order by id desc limit 60) x),
  'payouts',(select coalesce(jsonb_agg(to_jsonb(x) order by x.id desc),'[]') from (select id,amount,fee,phone,status,case when status='refused' then note else '' end note,created_at,done_at from payouts where user_id=p_user order by id desc limit 20) x)); end $$;
create or replace function admin_home(p_admin uuid, p_from timestamptz, p_to timestamptz) returns jsonb language sql stable set search_path = public as $$
  select admin_home_1(p_admin,p_from,p_to) || jsonb_build_object('payouts',(select count(*) from payouts where status='asked' or needs_code),
    'earnings',(select coalesce(sum(greatest(earnings,0)),0) from profiles)+(select coalesce(sum(amount),0) from payouts where status in ('asked','sending')),
    'agents',(select count(*) from profiles where role='agent'),'subagents',(select count(*) from profiles where role='subagent'),
    'agent_profit',(select coalesce(sum(seller_profit+parent_profit),0) from orders where created_at>=p_from and created_at<p_to and status in ('queued','sending','check','processing','completed'))) $$;
create or replace function admin_settings(p_admin uuid) returns jsonb language plpgsql stable set search_path = public as $$
begin perform admin_check(p_admin); return (select money_rules() || jsonb_build_object('supplier_sms',supplier_sms,'min_payout',min_payout,'payout_fee',payout_fee) from settings); end $$;
alter function admin_save_settings(uuid,jsonb) rename to admin_save_settings_1;
create function admin_save_settings(p_admin uuid, p jsonb) returns void language plpgsql set search_path = public as $$
begin perform admin_save_settings_1(p_admin,p); update settings set payout_fee=coalesce((p->>'payout_fee')::bigint,payout_fee); end $$;

revoke all on all functions in schema public from public, anon, authenticated;
grant execute on all functions in schema public to service_role;
commit;
