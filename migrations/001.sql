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
commit;
