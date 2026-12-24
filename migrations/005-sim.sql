-- A simulator of the game, for trying out files that visitors send in: the program, the maps and the states
-- it starts from, packed and in pieces. None of it is public. It has a schema of its own: only the account
-- of the site can read it, no address of the site gives it out, and backups leave it out.
-- Nothing that exists is changed, and running this again changes nothing. To undo it:
--   drop schema atelier_sim cascade;
begin;
create schema if not exists atelier_sim;
revoke all on schema atelier_sim from public;

-- A version never changes: something new gets a new name.
create table if not exists atelier_sim.versions(
  version text primary key check(version ~ '^[a-z0-9][a-z0-9.-]{0,39}$'),
  run text not null, -- which of the files is the program
  put timestamptz not null default now());

-- One row. off: the site is what it was without all this. probe: an administrator can measure how it runs
-- here. on: files that come in are tried out (nothing does that yet).
create table if not exists atelier_sim.state(
  singleton boolean primary key default true check(singleton),
  mode text not null default 'off' check(mode in ('off','probe','on')),
  version text references atelier_sim.versions,
  check(mode='off' or version is not null));
insert into atelier_sim.state default values on conflict do nothing;

create table if not exists atelier_sim.files(
  version text references atelier_sim.versions on delete cascade,
  path text check(path ~ '^[A-Za-z0-9_][A-Za-z0-9_.-]*(/[A-Za-z0-9_][A-Za-z0-9_.-]*){1,3}$'),
  size integer not null check(size between 1 and 200000000), -- unpacked, and so is what the SHA-256 is of
  sha text not null check(sha ~ '^[0-9a-f]{64}$'),
  primary key(version,path));
create table if not exists atelier_sim.pieces(
  version text,
  path text,
  part integer check(part between 0 and 199),
  body bytea not null check(octet_length(body) between 1 and 1000000), -- brotli
  -- For whoever puts it in and cannot read it.
  sha text generated always as (encode(sha256(body),'hex')) stored,
  primary key(version,path,part),
  foreign key(version,path) references atelier_sim.files on delete cascade);
-- It is packed already.
alter table atelier_sim.pieces alter column body set storage external;

-- Supabase can serve tables over its own API. With row security on and no policy it returns nothing.
alter table atelier_sim.versions enable row level security;
alter table atelier_sim.state enable row level security;
alter table atelier_sim.files enable row level security;
alter table atelier_sim.pieces enable row level security;

-- The account of the computer this comes from (see scripts/next-sim.ts) puts versions in, takes old ones
-- out and says which one is used. It can not read a single byte of them, and it can not make the site run
-- something else: that runs only the versions its own code names (KNOWN in server/sim-store.ts).
do $$ begin
  if exists(select from pg_roles where rolname='atelier_sync') then
    grant usage on schema atelier_sim to atelier_sync;
    grant select,update(mode,version) on atelier_sim.state to atelier_sync;
    grant select,insert,delete on atelier_sim.versions to atelier_sync;
    grant select,insert on atelier_sim.files to atelier_sync;
    grant select(version,path,part,sha),insert(version,path,part,body) on atelier_sim.pieces to atelier_sync;
  end if;
end $$;
commit;

-- 16 old tables, 4 of these, the switch is off, and sync_reads is not true.
select count(*) filter(where schemaname='atelier') as old_tables,
  count(*) filter(where schemaname='atelier_sim') as sim_tables,
  (select mode from atelier_sim.state) as mode,
  (select has_column_privilege(oid,'atelier_sim.pieces','body','select') from pg_roles
    where rolname='atelier_sync') as sync_reads
from pg_tables;
