begin;

-- Extend the existing, opt-in, revision-bound preview/confirm path to edit one expense.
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
