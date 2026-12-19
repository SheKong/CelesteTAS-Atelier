begin;
create schema if not exists atelier;
revoke all on schema atelier from public;
set local search_path=atelier;
create table if not exists state (singleton boolean primary key default true check(singleton), revision integer not null default 0, cleaned timestamptz);
insert into state default values on conflict do nothing;
create table if not exists accounts(id text primary key,d jsonb not null);
create unique index if not exists account_name on accounts(lower(d->>'name'));
create unique index if not exists account_provider on accounts((d->>'provider'));
create table if not exists agents(id text primary key,d jsonb not null,
  owner text generated always as (d->>'owner') stored not null references accounts);
create table if not exists tokens(id text primary key,d jsonb not null,
  owner text generated always as (d->>'owner') stored not null references accounts,
  agent text generated always as (d->>'agent') stored references agents);
create table if not exists projects(id text primary key,d jsonb not null,
  current_id text generated always as (d->>'current_id') stored);
create unique index if not exists project_key on projects((d->>'map'),(d->>'category'));
create table if not exists blobs(id text primary key check(length(id)=64),d jsonb not null, payload bytea not null);
create table if not exists baselines(id text primary key,d jsonb not null,
  project text generated always as (d->>'project') stored not null references projects,
  sha text generated always as (d->>'sha256') stored not null references blobs,
  version integer generated always as ((d->>'version')::integer) stored not null,
  unique(project,version),unique(project,id));
do $$ begin
  alter table projects add constraint pointer foreign key(id,current_id) references baselines(project,id) deferrable initially deferred;
exception when duplicate_object then null; end $$;
create table if not exists opportunities(id text primary key,d jsonb not null,
  project text generated always as (d->>'project') stored not null references projects,
  unique(project,id));
create table if not exists candidates(id text primary key,d jsonb not null,payload bytea, result bytea not null check(octet_length(result)=32),
  project text generated always as (d->>'project') stored not null,
  opportunity text generated always as (d->>'opportunity') stored not null,
  baseline text generated always as (d->>'baseline') stored not null,
  parent text generated always as (d->>'parent') stored,
  foreign key(project,baseline) references baselines(project,id),
  foreign key(project,opportunity) references opportunities(project,id),
  unique(project,id),foreign key(project,parent) references candidates(project,id) deferrable initially deferred,
  unique(baseline,result));
create index if not exists family on candidates(opportunity,baseline,(d->>'visibility'));
create table if not exists reviews(id text primary key,d jsonb not null,
  owner text generated always as (d->>'owner') stored not null references accounts,
  baseline text generated always as (d->>'baseline') stored not null references baselines);
create unique index if not exists vote on reviews((d->>'target'),baseline,(coalesce(d->>'agent',owner)));
create table if not exists activities(id text primary key,d jsonb not null,
  opportunity text generated always as (d->>'opportunity') stored references opportunities,
  candidate text generated always as (d->>'candidate') stored references candidates);
create index if not exists activity_target on activities(opportunity,candidate,(d->>'time'));
create unique index if not exists membership on activities(opportunity,(d->>'owner'),(d->>'kind')) where d->>'kind' in ('work','follow');
create table if not exists events(id text primary key,d jsonb not null);
create unique index if not exists events_seq on events(((d->>'seq')::bigint));
create table if not exists imports(id text primary key,d jsonb not null);
create table if not exists requests(id text primary key,digest text not null,reply jsonb not null,expires timestamptz default now()+interval '24 hours');
create table if not exists quotas(id text primary key, used bigint not null,expires timestamptz not null);
create index if not exists quota_expiry on quotas(expires);
create table if not exists errors(request_id text primary key, code text not null, time timestamptz default now());

-- Keep SQL-only initialization equivalent to the CLI. Re-running the migration
-- must not reset any existing current pointers or project configuration.
select revision from state for update;
with maps as (
  select n::text || side as map
  from generate_series(1,8) as n cross join unnest(array['A','B','C']) as side
  union all select '9'
), added as (
  insert into projects(id,d)
  select map || '-main', jsonb_build_object(
    'id',map || '-main','map',map,'category','main','ruleset','main-v1',
    'constraints','Standard chapter / main','current_id',null,'rev',1,
    'time',to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  ) from maps
  on conflict do nothing returning id
)
update state set revision=revision+1 where exists(select from added);

-- Database operators only. Web sign-in never confers a role. Serialize against
-- ordinary writes and invalidate the same revision used by server snapshots.
create or replace function atelier.bootstrap_admin(account_id text)
returns void language plpgsql security invoker set search_path=pg_catalog,atelier
as $$
declare
  event_id text := 'e_' || gen_random_uuid()::text;
  stamp text := to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  perform 1 from atelier.state for update;
  if exists(select from atelier.accounts where d->>'role'='admin')
     or exists(select from atelier.events where d->>'action'='bootstrap_admin') then
    raise exception 'ADMIN_ALREADY_INITIALIZED';
  end if;
  update atelier.accounts set d=(d-'map') || jsonb_build_object(
    'role','admin','admitted',true,'rev',(d->>'rev')::int+1,'decided',stamp
  ) where id=account_id and d->>'provider' is not null
    and not coalesce((d->>'suspended')::boolean,false);
  if not found then raise exception 'ACTIVE_ACCOUNT_REQUIRED'; end if;
  insert into atelier.events(id,d)
  select event_id,jsonb_build_object(
    'id',event_id,'rev',1,'time',stamp,'seq',count(*)+1,
    'owner','database','target',account_id,'action','bootstrap_admin',
    'reason','Initial administrator','public',false
  ) from atelier.events;
  update atelier.state set revision=revision+1;
end $$;
revoke all on function atelier.bootstrap_admin(text) from public;
commit;
