begin;

-- A dedicated FinTrack server credential carries no database role or read access.
-- Store only its digest. A user JWT and website opt-in are also required.
alter table fintrack_private.mcp_config add column write_key_hash text
  check (write_key_hash ~ '^[a-f0-9]{64}$');
revoke select on fintrack_private.mcp_config from authenticated;
grant select (resource,client_id) on fintrack_private.mcp_config to authenticated;

create table fintrack_private.mcp_permissions (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  client_id text not null,
  pending_id uuid,
  session_id text,
  valid_until timestamptz,
  base_revision integer,
  pending_record jsonb
);
alter table fintrack_private.mcp_permissions enable row level security;
revoke all on fintrack_private.mcp_permissions from public, anon, authenticated;

-- Only the direct website session can grant or remove this capability.
create function fintrack_private.permissions(enabled boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  owner uuid := auth.uid();
  client text;
begin
  if owner is null or auth.jwt()->>'client_id' is not null
     or auth.jwt()->>'aud' is distinct from 'authenticated' or auth.jwt()->>'is_anonymous' = 'true' then
    raise insufficient_privilege;
  end if;
  select client_id into client from fintrack_private.mcp_config where write_key_hash is not null;
  if enabled is not null then
    delete from fintrack_private.mcp_permissions where owner_id = owner;
    if enabled then
      if client is null then raise exception 'MCP writes are not configured'; end if;
      insert into fintrack_private.mcp_permissions(owner_id,client_id) values (owner,client);
    end if;
  end if;
  return exists (select 1 from fintrack_private.mcp_permissions where owner_id = owner and client_id = client);
end;
$$;

create function public.fintrack_mcp_permissions(enabled boolean default null)
returns boolean language sql security invoker set search_path = '' as $$
  select fintrack_private.permissions(enabled)
$$;

-- At most one proposal per owner. Confirmations can only append the exact record
-- staged by the server, once, under the original OAuth session and revision.
create function fintrack_private.change_record(server_key text, expected_revision integer,
    draft jsonb, confirmation uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner uuid := auth.uid();
  claims jsonb := auth.jwt();
  grant_row fintrack_private.mcp_permissions%rowtype;
  ver integer;
  doc jsonb;
  pending uuid;
  expiry timestamptz;
  item jsonb;
  collection text;
begin
  if owner is null or claims->>'is_anonymous' = 'true' or nullif(claims->>'session_id','') is null
     or claims->>'fintrack_access' is distinct from 'read' or expected_revision is null
     or not exists (
       select 1 from fintrack_private.mcp_config where client_id = claims->>'client_id'
       and resource = claims->>'aud'
       and write_key_hash = encode(sha256(convert_to(server_key,'UTF8')), 'hex')
     ) then raise insufficient_privilege; end if;
  select * into grant_row from fintrack_private.mcp_permissions
    where owner_id = owner and client_id = claims->>'client_id' for update;
  if not found then raise insufficient_privilege; end if;
  select revision,document into ver,doc from fintrack_private.ledgers where owner_id = owner for update;
  ver := coalesce(ver,0);
  if ver <> expected_revision then raise sqlstate 'PT409' using message = 'Stale revision'; end if;
  if confirmation is null then
    if draft is null or jsonb_typeof(draft) <> 'object' or octet_length(draft::text) > 50000
       or nullif(draft->>'id','') is null then raise invalid_parameter_value; end if;
    if draft->>'kind' = 'expense' then
      if not (draft ?& array['amountMinor','occurredAt','createdAt','updatedAt','note','category','account'])
         or jsonb_typeof(draft->'amountMinor') <> 'number'
         or (draft->>'amountMinor') !~ '^[1-9][0-9]{0,11}$'
         or draft->>'account' not in ('wallet','savings','investment') then raise invalid_parameter_value; end if;
    elsif not (draft ? 'kind') and draft ?& array['allocations','effectiveMonth','revision','shares','createdAt'] then
      if jsonb_typeof(draft->'allocations') <> 'array'
         or (draft->>'effectiveMonth') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then raise invalid_parameter_value; end if;
    else raise invalid_parameter_value;
    end if;
    pending := gen_random_uuid();
    expiry := clock_timestamp() + interval '10 minutes';
    update fintrack_private.mcp_permissions set pending_id = pending, valid_until = expiry,
      base_revision = ver, session_id = claims->>'session_id', pending_record = draft where owner_id = owner;
    return jsonb_build_object('confirmationId',pending,'expiresAt',expiry);
  end if;
  if draft is not null or grant_row.pending_id is distinct from confirmation
      or grant_row.session_id is distinct from claims->>'session_id'
      or grant_row.valid_until <= clock_timestamp() or grant_row.base_revision is distinct from ver then
    raise sqlstate 'PT409' using message = 'Invalid or stale preview';
  end if;
  item := grant_row.pending_record;
  collection := case when item->>'kind' = 'expense' then 'entries' else 'plans' end;
  doc := coalesce(doc, '{"schemaVersion":9,"currency":"EGP","entries":[],"plans":[],"transfers":[],
    "openings":[],"expectedIncomes":[],"wishlist":[],"investments":[],"investmentEvents":[],
    "recurringExpenses":[],"recurringPayments":[]}'::jsonb);
  doc := jsonb_set(doc,array[collection],(doc->collection) || jsonb_build_array(item));
  if ver = 0 then
    insert into fintrack_private.ledgers(owner_id,revision,document) values(owner,1,doc) on conflict do nothing;
  else
    update fintrack_private.ledgers set document = doc,revision = ver+1,updated_at = now()
      where owner_id = owner and revision = ver;
  end if;
  if not found then raise sqlstate 'PT409' using message = 'Stale revision'; end if;
  update fintrack_private.mcp_permissions set pending_id = null, pending_record = null, session_id = null,
    base_revision = null, valid_until = null where owner_id = owner;
  return jsonb_build_object('revision',ver+1,'savedId',item->>'id','collection',collection);
end;
$$;

create function public.fintrack_mcp_change(server_key text, expected_revision integer,
    draft jsonb default null, confirmation uuid default null)
returns jsonb language sql security invoker set search_path = '' as $$
  select fintrack_private.change_record(server_key,expected_revision,draft,confirmation)
$$;

revoke all on function fintrack_private.permissions(boolean), public.fintrack_mcp_permissions(boolean),
  fintrack_private.change_record(text,integer,jsonb,uuid), public.fintrack_mcp_change(text,integer,jsonb,uuid)
  from public, anon;
grant execute on function fintrack_private.permissions(boolean), public.fintrack_mcp_permissions(boolean),
  fintrack_private.change_record(text,integer,jsonb,uuid), public.fintrack_mcp_change(text,integer,jsonb,uuid)
  to authenticated;
alter table fintrack_private.mcp_config enable row level security;
create policy config_read on fintrack_private.mcp_config for select to authenticated, supabase_auth_admin using (true);
commit;
