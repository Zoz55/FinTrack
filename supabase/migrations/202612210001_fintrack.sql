begin;

-- Keep fintrack_private out of the Data API's exposed schemas.
create schema fintrack_private;
revoke all on schema fintrack_private from public, anon;
grant usage on schema fintrack_private to authenticated, supabase_auth_admin;

create table fintrack_private.ledgers (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  revision integer not null check (revision > 0),
  document jsonb not null check (
    document @> '{"schemaVersion":9,"currency":"EGP"}'::jsonb
    and document ?& array['entries','plans','transfers','openings','expectedIncomes',
      'wishlist','investments','investmentEvents','recurringExpenses','recurringPayments']
    and jsonb_typeof(document->'entries') = 'array'
    and octet_length(document::text) <= 25000000
  ),
  updated_at timestamptz not null default now()
);
alter table fintrack_private.ledgers enable row level security;
revoke all on fintrack_private.ledgers from public, anon, authenticated;
grant select, insert, update on fintrack_private.ledgers to authenticated;

-- One dedicated, pre-registered OAuth client per FinTrack deployment.
create table fintrack_private.mcp_config (
  singleton boolean primary key default true check (singleton),
  client_id text not null check (length(client_id) > 0),
  resource text not null check (resource ~ '^https://[^/]+/mcp$')
);
revoke all on fintrack_private.mcp_config from public, anon, authenticated;
grant select on fintrack_private.mcp_config to supabase_auth_admin, authenticated;

create function public.fintrack_token_hook(event jsonb)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  claims jsonb := event->'claims';
  client text := coalesce(claims->>'client_id', event->>'client_id');
  audience text;
begin
  select resource into audience from fintrack_private.mcp_config where client_id = client;
  if audience is not null then
    claims := claims || jsonb_build_object('aud', audience, 'client_id', client, 'fintrack_access', 'read');
  end if;
  return jsonb_build_object('claims', claims);
end;
$$;
revoke all on function public.fintrack_token_hook(jsonb) from public, anon, authenticated;
grant execute on function public.fintrack_token_hook(jsonb) to supabase_auth_admin;

create policy website on fintrack_private.ledgers for all to authenticated
using (
  owner_id = (select auth.uid()) and (select auth.jwt()->>'client_id') is null
  and (select auth.jwt()->>'aud') = 'authenticated'
  and (select auth.jwt()->>'is_anonymous') is distinct from 'true'
);
create policy assistant_read on fintrack_private.ledgers for select to authenticated
using (
  owner_id = (select auth.uid()) and (select auth.jwt()->>'fintrack_access') = 'read'
  and exists (select 1 from fintrack_private.mcp_config
              where client_id = (select auth.jwt()->>'client_id') and resource = (select auth.jwt()->>'aud'))
);

-- Supabase's gateway verifies the signed project access token. This RPC also
-- checks which audience may read, even if the account has no rows yet.
create function public.fintrack_read(mcp_resource text default null)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  claims jsonb := auth.jwt();
  snapshot jsonb;
begin
  if auth.uid() is null or claims->>'is_anonymous' = 'true' then
    raise insufficient_privilege;
  end if;
  if mcp_resource is null then
    if claims->>'client_id' is not null or claims->>'aud' is distinct from 'authenticated' then
      raise insufficient_privilege;
    end if;
  elsif claims->>'fintrack_access' is distinct from 'read'
     or claims->>'aud' is distinct from mcp_resource
     or not exists (select 1 from fintrack_private.mcp_config
                    where client_id = claims->>'client_id' and resource = mcp_resource) then
    raise insufficient_privilege;
  end if;
  select jsonb_build_object('revision', revision, 'document', document) into snapshot
    from fintrack_private.ledgers where owner_id = auth.uid();
  return coalesce(snapshot, '{"revision":0,"document":null}'::jsonb);
end;
$$;

create function public.fintrack_save(expected_revision integer, next_document jsonb)
returns integer language plpgsql security invoker set search_path = '' as $$
declare
  saved integer;
begin
  if auth.uid() is null or auth.jwt()->>'client_id' is not null
     or auth.jwt()->>'aud' is distinct from 'authenticated' or auth.jwt()->>'is_anonymous' = 'true' then
    raise insufficient_privilege;
  end if;
  if expected_revision = 0 then
    insert into fintrack_private.ledgers(owner_id, revision, document)
      values (auth.uid(), 1, next_document)
      on conflict do nothing returning revision into saved;
  else
    update fintrack_private.ledgers
       set document = next_document, revision = revision + 1, updated_at = now()
     where owner_id = auth.uid() and revision = expected_revision
     returning revision into saved;
  end if;
  if saved is null then raise sqlstate 'PT409' using message = 'Stale ledger revision'; end if;
  return saved;
end;
$$;
revoke all on function public.fintrack_read(text), public.fintrack_save(integer,jsonb) from public, anon;
grant execute on function public.fintrack_read(text), public.fintrack_save(integer,jsonb) to authenticated;
commit;
