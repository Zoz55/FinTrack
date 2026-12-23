begin;

-- The deployment still has one MCP resource and one server credential.
-- A consent belongs to one FinTrack owner and one ChatGPT registration.
create table fintrack_private.chat_connections (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  client_id uuid not null unique,
  consent_id uuid not null unique
);
alter table fintrack_private.chat_connections enable row level security;
revoke all on fintrack_private.chat_connections from public, anon, authenticated;

-- Keep the original approved connector and its opt-in. Do not adopt other clients.
insert into fintrack_private.chat_connections(owner_id, client_id, consent_id)
  select g.user_id, g.client_id, g.id from auth.oauth_consents g
  join fintrack_private.mcp_config cfg on cfg.client_id = g.client_id::text
  where g.revoked_at is null;

create function fintrack_private.active_client(subject uuid)
returns text language sql stable security definer set search_path = '' as $$
  select p.client_id::text from fintrack_private.chat_connections p
    join auth.oauth_consents g on g.id = p.consent_id and g.user_id = p.owner_id and g.client_id = p.client_id
    join auth.oauth_clients c on c.id = p.client_id
    where p.owner_id = subject and g.revoked_at is null and c.deleted_at is null
      and c.redirect_uris ~ '^https://chatgpt[.]com/(connector/oauth/[a-zA-Z0-9_-]+|connector_platform_oauth_redirect)$'
      and (c.registration_type::text = 'dynamic' or exists (
        select 1 from fintrack_private.mcp_config where client_id = c.id::text))
$$;
revoke all on function fintrack_private.active_client(uuid) from public, anon, authenticated;

create function fintrack_private.session_client()
returns text language sql stable security definer set search_path = '' as $$
  select fintrack_private.active_client(auth.uid())
$$;
revoke all on function fintrack_private.session_client() from public, anon;
grant execute on function fintrack_private.session_client() to authenticated;

create or replace function public.fintrack_mcp_client_id()
returns text language plpgsql stable security invoker set search_path = '' as $$
begin
  if auth.uid() is null or auth.jwt()->>'client_id' is not null
     or auth.jwt()->>'aud' is distinct from 'authenticated' or auth.jwt()->>'is_anonymous' = 'true' then
    raise insufficient_privilege;
  end if;
  return fintrack_private.session_client();
end;
$$;

-- Only a direct website session, after Supabase records the user's approval.
-- For an automatic re-approval Supabase returns just the redirect, so resolve
-- the client from the matching request instead of trusting URL parameters.
create function public.fintrack_connect_chatgpt(request_id text, approved_client uuid default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  subject uuid := auth.uid();
  target uuid := approved_client;
  consent uuid;
  prior text;
begin
  if subject is null or auth.jwt()->>'client_id' is not null
     or auth.jwt()->>'aud' is distinct from 'authenticated' or auth.jwt()->>'is_anonymous' = 'true' then
    raise insufficient_privilege;
  end if;
  if target is null then
    select client_id into target from auth.oauth_authorizations
      where authorization_id = request_id and user_id = subject and status::text = 'approved';
  end if;
  select g.id into consent from auth.oauth_consents g join auth.oauth_clients c on c.id = g.client_id
    where g.user_id = subject and g.client_id = target and g.revoked_at is null and c.deleted_at is null
      and c.redirect_uris ~ '^https://chatgpt[.]com/(connector/oauth/[a-zA-Z0-9_-]+|connector_platform_oauth_redirect)$'
      and (c.registration_type::text = 'dynamic' or exists (
        select 1 from fintrack_private.mcp_config where client_id = c.id::text));
  if consent is null then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended(subject::text, 0));
  prior := fintrack_private.active_client(subject);
  if prior is not null and prior <> target::text then
    raise exception 'Revoke the current connection first';
  end if;
  if prior is null then
    delete from fintrack_private.mcp_permissions where owner_id = subject;
    insert into fintrack_private.chat_connections(owner_id, client_id, consent_id)
      values (subject, target, consent)
      on conflict (owner_id) do update set client_id = excluded.client_id, consent_id = excluded.consent_id;
  end if;
  return target::text;
exception when unique_violation then
  raise exception 'Create a separate ChatGPT connector for this account';
end;
$$;
revoke all on function public.fintrack_connect_chatgpt(text,uuid) from public, anon;
grant execute on function public.fintrack_connect_chatgpt(text,uuid) to authenticated;

create or replace function public.fintrack_token_hook(event jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  claims jsonb := event->'claims';
  client text := coalesce(claims->>'client_id', event->>'client_id');
  audience text;
begin
  if client is not null then
    if client is distinct from fintrack_private.active_client((claims->>'sub')::uuid) then
      raise insufficient_privilege;
    end if;
    select resource into strict audience from fintrack_private.mcp_config;
    claims := claims || jsonb_build_object('aud', audience, 'client_id', client, 'fintrack_access', 'read');
  end if;
  return jsonb_build_object('claims', claims);
end;
$$;
revoke all on function public.fintrack_token_hook(jsonb) from public, anon, authenticated;
grant execute on function public.fintrack_token_hook(jsonb) to supabase_auth_admin;

alter policy assistant_read on fintrack_private.ledgers using (
  owner_id = (select auth.uid()) and (select auth.jwt()->>'fintrack_access') = 'read'
  and (select fintrack_private.session_client()) = (select auth.jwt()->>'client_id')
  and exists (select 1 from fintrack_private.mcp_config where resource = (select auth.jwt()->>'aud'))
);

create or replace function public.fintrack_read(mcp_resource text default null)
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
                    where fintrack_private.session_client() = claims->>'client_id' and resource = mcp_resource) then
    raise insufficient_privilege;
  end if;
  select jsonb_build_object('revision', revision, 'document', document) into snapshot
    from fintrack_private.ledgers where owner_id = auth.uid();
  return coalesce(snapshot, '{"revision":0,"document":null}'::jsonb);
end;
$$;

create or replace function fintrack_private.permissions(enabled boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  owner uuid := auth.uid();
  client text;
begin
  if owner is null or auth.jwt()->>'client_id' is not null
     or auth.jwt()->>'aud' is distinct from 'authenticated' or auth.jwt()->>'is_anonymous' = 'true' then
    raise insufficient_privilege;
  end if;
  select fintrack_private.active_client(owner) into client from fintrack_private.mcp_config where write_key_hash is not null;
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

create or replace function fintrack_private.change_record(server_key text, expected_revision integer,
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
  original jsonb;
  target_index integer;
  is_edit boolean;
begin
  if owner is null or claims->>'is_anonymous' = 'true' or nullif(claims->>'session_id','') is null
     or claims->>'fintrack_access' is distinct from 'read' or expected_revision is null
     or not exists (
       select 1 from fintrack_private.mcp_config where fintrack_private.active_client(owner) = claims->>'client_id'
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
    if draft->>'kind' = 'expense_edit' then
      -- An edit can only replace an existing unlinked expense belonging to this owner.
      select value, (ordinality-1)::integer into original, target_index
        from jsonb_array_elements(doc->'entries') with ordinality
        where value->>'id' = draft->>'id' and value->>'kind' = 'expense';
      item := draft->'record';
      if not found or jsonb_typeof(item) is distinct from 'object'
          or item->>'kind' is distinct from 'expense'
          or item->>'id' is distinct from original->>'id'
          or item->>'createdAt' is distinct from original->>'createdAt'
          or not (item ?& array['id','kind','amountMinor','occurredAt','createdAt','updatedAt','note','category'])
          or jsonb_typeof(item->'amountMinor') is distinct from 'number'
          or coalesce(item->>'amountMinor','') !~ '^[1-9][0-9]{0,11}$'
          or (item ? 'account' and coalesce(item->>'account','') not in ('wallet','savings','investment'))
          or jsonb_typeof(item->'note') is distinct from 'string'
          or length(trim(item->>'note')) not between 1 and 300
          or jsonb_typeof(item->'category') is distinct from 'string'
          or length(trim(item->>'category')) not between 1 and 60
          or exists (select 1 from jsonb_array_elements(doc->'investmentEvents') where value->>'entryId'=draft->>'id')
          or exists (select 1 from jsonb_array_elements(doc->'recurringPayments') where value->>'entryId'=draft->>'id')
          then raise invalid_parameter_value; end if;
    elsif draft->>'kind' = 'expense' then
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
  is_edit := item->>'kind' = 'expense_edit';
  collection := case when is_edit or item->>'kind' = 'expense' then 'entries' else 'plans' end;
  doc := coalesce(doc, '{"schemaVersion":9,"currency":"EGP","entries":[],"plans":[],"transfers":[],
    "openings":[],"expectedIncomes":[],"wishlist":[],"investments":[],"investmentEvents":[],
    "recurringExpenses":[],"recurringPayments":[]}'::jsonb);
  if is_edit then
    select (ordinality-1)::integer into target_index
      from jsonb_array_elements(doc->'entries') with ordinality
      where value->>'id' = item->>'id' and value->>'kind' = 'expense';
    if not found then raise sqlstate 'PT409' using message = 'Expense not found'; end if;
    item := item->'record';
    doc := jsonb_set(doc,array['entries',target_index::text],item,false);
  else
    -- Reject duplicate identities rather than appending an invalid ledger.
    if exists (select 1 from jsonb_array_elements(doc->collection) where value->>'id'=item->>'id')
      then raise invalid_parameter_value; end if;
    doc := jsonb_set(doc,array[collection],(doc->collection) || jsonb_build_array(item));
  end if;
  if ver = 0 then
    insert into fintrack_private.ledgers(owner_id,revision,document) values(owner,1,doc) on conflict do nothing;
  else
    update fintrack_private.ledgers set document = doc,revision = ver+1,updated_at = now()
      where owner_id = owner and revision = ver;
  end if;
  if not found then raise sqlstate 'PT409' using message = 'Stale revision'; end if;
  update fintrack_private.mcp_permissions set pending_id = null, pending_record = null, session_id = null,
    base_revision = null, valid_until = null where owner_id = owner;
  return jsonb_build_object('revision',ver+1,'savedId',item->>'id','collection',collection,'operation',case when is_edit then 'edit' else 'append' end);
end;
$$;

commit;
