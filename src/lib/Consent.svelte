<script lang="ts">
  import { onMount } from 'svelte';
  import type { SupabaseClient, Session, OAuthAuthorizationDetails } from '@supabase/supabase-js';
  let { client, session, authorizationId, logout }: {
    client: SupabaseClient; session: Session; authorizationId: string; logout: () => Promise<void>
  } = $props();
  let details = $state.raw<OAuthAuthorizationDetails | null>(null);
  let error = $state('');
  let busy = $state(false);

  function callback(value: string) {
    const url = new URL(value);
    if (url.origin !== 'https://chatgpt.com' || !/^\/(connector_platform_oauth_redirect|connector\/oauth\/[\w-]+)$/.test(url.pathname)) {
      throw new Error('Unexpected callback');
    }
    return url.href;
  }
  onMount(() => {
    async function inspect() {
      if (!/^[\w-]{1,256}$/.test(authorizationId)) throw new Error();
      const { data } = await client.auth.oauth.getAuthorizationDetails(authorizationId);
      if (!data) throw new Error();
      if ('redirect_url' in data) { location.replace(callback(data.redirect_url)); return; }
      const { data: registered, error: configError } = await client.rpc('fintrack_mcp_client_id');
      if (configError || typeof registered !== 'string' || data.client.id !== registered ||
          data.user.id !== session.user.id || data.authorization_id !== authorizationId) throw new Error();
      callback(data.redirect_uri);
      details = data;
    }
    inspect().catch(() => error = 'This request is invalid or expired. Start again from ChatGPT.');
  });
  async function decide(allow: boolean) {
    if (busy || !details) return;
    busy = true;
    try {
      const oauth = client.auth.oauth;
      const options = { skipBrowserRedirect: true };
      const { data } = allow ? await oauth.approveAuthorization(authorizationId, options)
        : await oauth.denyAuthorization(authorizationId, options);
      if (!data) throw new Error();
      location.replace(callback(data.redirect_url));
    } catch { error = 'Could not complete authorization. Start again from ChatGPT.'; }
    finally { busy = false; }
  }
</script>

<section class="panel backup-card">
  <p class="eyebrow">FINTRACK · {session.user.email}</p>
  <h1>Connect ChatGPT?</h1>
  {#if error}<p class="form-error" role="alert">{error}</p>
  {:else if details}
    <p>{details.client.name} will have read access to your ledger, including transaction notes. If you enable changes under Backup &amp; data, it can also add and correct expenses and revise allocation plans. After connecting, you can enable changes in FinTrack. It cannot delete transactions.</p>
    <p>Identity permissions requested — {details.scope}. You can revoke access under Backup &amp; data.</p>
    <div class="dialog-actions">
      <button class="secondary-button" disabled={busy} onclick={() => decide(false)}>Deny</button>
      <button class="primary-button" disabled={busy} onclick={() => decide(true)}>Connect ChatGPT</button>
    </div>
  {:else}<p>Checking the connection request…</p>{/if}
  <button class="text-button" disabled={busy} onclick={logout}>Sign out</button>
</section>
<style>
  section { width: min(calc(100% - 36px), 480px); margin: 12vh auto; }
  p { margin: 16px 0; overflow-wrap: anywhere; }
</style>
