begin;

-- The registered public OAuth client ID has one source of truth: mcp_config.
-- Only a direct signed-in website session may discover it; no secret or digest
-- is exposed and no permission is granted by looking it up.
create function public.fintrack_mcp_client_id()
returns text language plpgsql stable security invoker set search_path = '' as $$
declare
  registered text;
begin
  if auth.uid() is null or auth.jwt()->>'client_id' is not null
     or auth.jwt()->>'aud' is distinct from 'authenticated'
     or auth.jwt()->>'is_anonymous' = 'true' then
    raise insufficient_privilege;
  end if;
  select client_id into registered from fintrack_private.mcp_config;
  return registered;
end;
$$;
revoke all on function public.fintrack_mcp_client_id() from public, anon, authenticated;
grant execute on function public.fintrack_mcp_client_id() to authenticated;

commit;
