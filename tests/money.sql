\set ON_ERROR_STOP 1
set role postgres;
insert into auth.users(id,email) values ('00000000-0000-0000-0000-000000000001','a@x'),('00000000-0000-0000-0000-000000000002','b@x');
insert into products(kind,network,name,supplier_code,cost,price,agent_price,active) values ('data','MTN','1GB','1',400,500,450,true),('checker','WAEC','BECE','bece',1000,1500,1200,true),('data','MTN','off','2',1,2,2,false);
set role service_role;
create function pg_temp.fails(q text, want text) returns void language plpgsql as $$ begin
  begin execute q; exception when others then if sqlerrm like '%'||want||'%' then return; end if; raise exception 'wrong error % for %', sqlerrm, q; end;
  raise exception 'should have failed: %', q; end $$;
create function pg_temp.ok(b boolean, w text) returns void language plpgsql as $$ begin if b is not true then raise exception 'FAIL %', w; end if; end $$;
do $$ declare a uuid := '00000000-0000-0000-0000-000000000001'; r text; o orders; n int; begin
  r := (start_topup(a,2000)).ref;
  perform confirm_payment(r,2000,'GHS','momo'); perform confirm_payment(r,2000,'GHS','momo');
  perform pg_temp.ok((select balance from profiles where id=a)=2000,'topup counted once');
  r := (start_topup(a,2000)).ref; perform confirm_payment(r,100,'GHS','momo');
  perform pg_temp.ok((select balance from profiles where id=a)=2000,'short payment gives nothing');
  r := (start_topup(a,2000)).ref; perform confirm_payment(r,2000,'NGN','card');
  perform pg_temp.ok((select balance from profiles where id=a)=2000,'wrong currency gives nothing');
  perform buy_with_wallet(a,'[{"product_id":1,"phone":"0240000000"}]','key-00001','web');
  perform buy_with_wallet(a,'[{"product_id":1,"phone":"0240000000"}]','key-00001','web');
  perform pg_temp.ok((select balance from profiles where id=a)=1500 and (select count(*) from orders)=1,'double press charged once');
  perform pg_temp.fails(format($q$select buy_with_wallet(%L,'[{"product_id":1,"phone":"0240000000"},{"product_id":2,"phone":"0240000000","qty":2}]','key-00002','web')$q$,a),'NOT_ENOUGH_MONEY');
  perform pg_temp.ok((select balance from profiles where id=a)=1500 and (select count(*) from orders)=1,'all or nothing');
  perform pg_temp.fails(format($q$select buy_with_wallet(%L,'[{"product_id":3,"phone":"0240000000"}]','key-00003','web')$q$,a),'NOT_AVAILABLE');
  perform pg_temp.fails(format($q$select buy_with_wallet(%L,'[{"product_id":2,"phone":"0240000000","qty":-5}]','key-00004','web')$q$,a),'check constraint');
  select count(*) into n from claim_orders(10); perform pg_temp.ok(n=1,'claim');
  select count(*) into n from claim_orders(10); perform pg_temp.ok(n=0,'claim only once');
  perform update_order((select id from orders limit 1),'failed',null,'no stock',null);
  perform fail_order((select id from orders limit 1),'again');
  perform pg_temp.ok((select balance from profiles where id=a)=2000,'refund once');
  perform update_order((select id from orders limit 1),'completed',null,'late',null);
  perform pg_temp.ok((select status from orders limit 1)='refunded','refunded stays refunded');
  r := (start_guest_order(1,'0240000000',1,'g@x')).ref; perform confirm_payment(r,500,'GHS','momo');
  select * into o from orders where payment_ref=r; perform pg_temp.ok(o.status='queued','guest queued');
  o := fail_order(o.id,'x'); perform pg_temp.ok(o.status='refund_due','guest refund due');
  update profiles set role='agent' where id=a;
  perform pg_temp.ok((select amount from buy_with_wallet(a,'[{"product_id":1,"phone":"0240000000"}]','key-00005','api'))=450,'agent price');
  perform pg_temp.fails(format('select adjust_wallet(%L,%L,100,%L)',a,a,'x'),'NOT_ALLOWED');
  perform pg_temp.ok((select sum(amount) from wallet_entries where user_id=a)=(select balance from profiles where id=a),'ledger equals balance');
end $$;
reset role; set role authenticated;
do $$ declare t text; begin
  foreach t in array array['select * from public.profiles','select * from public.orders','select * from public.settings','select public.make_admin(''a@x'')','select public.sales_summary(now(),now())'] loop
    begin execute t; raise exception 'OPEN: %',t; exception when insufficient_privilege then null; end; end loop; end $$;
select 'all money tests passed';
