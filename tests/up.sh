#!/bin/bash
# Throwaway local database on port 5491
HERE=$(cd "$(dirname "$0")" && pwd); D=/tmp/bdpg; B=/usr/lib/postgresql/16/bin
[ -f $D/postmaster.pid ] && su postgres -c "$B/pg_ctl -D $D stop -m immediate" >/dev/null
rm -rf $D; mkdir $D; chown postgres $D; su postgres -c "$B/initdb -D $D -A trust >/dev/null"
setsid su postgres -c "$B/postgres -D $D -p 5491 -k /tmp" >/tmp/bdpg.log 2>&1 </dev/null &
P="psql -h /tmp -p 5491 -U postgres -qAt -v ON_ERROR_STOP=1"
for i in $(seq 20); do sleep .5; $P -c 'select 1' >/dev/null 2>&1 && break; done
$P <<'SQL'
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth; create table auth.users(id uuid primary key default gen_random_uuid(), email text unique, raw_user_meta_data jsonb);
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant all on functions to anon, authenticated;
SQL
for f in "$HERE"/../database/0*.sql; do $P -f "$f" || exit 1; done && echo ready
