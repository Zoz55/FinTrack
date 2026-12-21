<script lang="ts">
  import { onMount } from 'svelte';
  import { registerSW } from 'virtual:pwa-register';
  import { createClient, type Session } from '@supabase/supabase-js';
  import App from './App.svelte';
  import Consent from './lib/Consent.svelte';
  import { CloudLedger, readLegacyLedger, downloadBackup } from './lib/storage';

  async function rescue() {
    try { downloadBackup(await readLegacyLedger()); }
    catch (e) { error = e instanceof Error ? e.message : 'Unable to read the old browser ledger.'; }
  }
  const authorizationId = new URLSearchParams(location.search).get('authorization_id');
  const chatClient = import.meta.env.VITE_CHATGPT_CLIENT_ID;
  let writes = $state<boolean | null>(null);
  let permissionBusy = $state(false);
  let permissionError = $state('');
  async function permissions(enabled?: boolean) {
    if (!client || !chatClient || permissionBusy) return false;
    permissionBusy = true;
    permissionError = '';
    const owner = session?.user.id;
    try {
      const { data, error } = await client.rpc('fintrack_mcp_permissions', enabled === undefined ? {} : {enabled});
      if (owner !== session?.user.id) return false;
      if (error || typeof data !== 'boolean') throw new Error();
      writes = data;
      return true;
    } catch {
      permissionError = 'Could not verify ChatGPT permissions. Check the server configuration and try again.';
      return false;
    } finally { permissionBusy = false; }
  }
  $effect(() => {
    const owner = session?.user.id;
    writes = null;
    if (!owner || !chatClient || authorizationId) return;
    const timer = setTimeout(() => void permissions(), 0);
    return () => clearTimeout(timer);
  });
  async function toggleAccess() {
    if (writes === null) { await permissions(); return; }
    if (!writes && !confirm('Allow your linked ChatGPT client to post expenses and revise plans after review? Review the details before confirming each change in ChatGPT.')) return;
    await permissions(!writes);
  }
  async function revoke() {
    if (!client || !chatClient || !confirm('Revoke ChatGPT access to FinTrack?')) return;
    const disabled = await permissions(false);
    const result = await client.auth.oauth.revokeGrant({clientId: chatClient});
    alert(result.error || !disabled ? 'Could not confirm full revocation. Check your account and retry.' :
      'Access revoked. Existing access tokens may work until they expire.');
  }

  const url = import.meta.env.VITE_SUPABASE_URL ?? '';
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '';
  const configured = /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(url) && key?.startsWith('sb_publishable_');
  const client = configured ? createClient(url, key, {
    auth: { persistSession: false, detectSessionInUrl: false, autoRefreshToken: true }
  }) : null;
  let session = $state.raw<Session | null>(null);
  let email = $state('');
  let password = $state('');
  let error = $state('');
  let busy = $state(false);
  let updateReady = $state(false);
  const updateSW = registerSW({ onNeedRefresh() { updateReady = true; } });

  onMount(() => {
    const listener = client?.auth.onAuthStateChange((_event, value) => { session = value; });
    return () => listener?.data.subscription.unsubscribe();
  });
  async function login(event: SubmitEvent) {
    event.preventDefault();
    if (!client || busy) return;
    error = ''; busy = true;
    try {
      const result = await client.auth.signInWithPassword({ email: email.trim(), password });
      if (result.error) error = 'Sign-in failed. Check your email, password and connection.';
    } catch { error = 'Could not reach Supabase. Try again when connected.'; }
    finally { password = ''; busy = false; }
  }
  async function logout() {
    session = null;
    try { await client?.auth.signOut({ scope: 'local' }); }
    finally { location.replace('/'); }
  }
  const store = new CloudLedger((name, params) => client!.rpc(name, params));
</script>

{#if updateReady}
  <div class="update-banner"><span>Finish your changes before updating. You’ll need to sign in again.</span>
    <button class="text-button" onclick={() => updateSW(true)}>Update app</button>
  </div>
{/if}
{#if session && client}
  {#key session.user.id}
    {#if authorizationId}
      <Consent {client} {session} {authorizationId} {logout} />
    {:else}
      <App {store} email={session.user.email ?? ''} {logout} revoke={chatClient ? revoke : undefined}
        {writes} {permissionBusy} {permissionError} {toggleAccess} />
    {/if}
  {/key}
{:else}
  <main class="gateway">
    <section class="panel backup-card">
      <div class="brand"><span class="brand-mark">f<span>↗</span></span>fintrack<span class="brand-dot">.</span></div>
      {#if client}
        <h1>Sign in to FinTrack</h1>
        <p>{authorizationId ? 'Continue to review the ChatGPT request.' : 'Open your Supabase ledger.'} Sign in again after reloading or closing this page.</p>
        <form onsubmit={login}>
          <label class="form-label">Email<input type="email" required autocomplete="username" bind:value={email} /></label>
          <label class="form-label">Password<input type="password" required autocomplete="current-password" bind:value={password} /></label>
          {#if error}<p class="form-error" role="alert">{error}</p>{/if}
          <button class="primary-button full-width" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        </form>
        {#if !authorizationId}
          <p>Moving from the offline app? You can download your old records from this browser before signing in. To import them, sign in and open Backup &amp; data.</p>
          <button class="text-button" disabled={busy} onclick={rescue}>Download old browser records</button>
        {/if}
      {:else}
        <h1>Connect Supabase</h1>
        <p role="alert">This build needs a Supabase project URL and publishable key. Follow DEPLOYMENT.md, then rebuild FinTrack. Earlier browser records are untouched.</p>
        <button class="secondary-button" onclick={rescue}>Download old browser records</button>
        {#if error}<p class="form-error" role="alert">{error}</p>{/if}
      {/if}
    </section>
  </main>
{/if}

<style>
  .gateway { min-height: 100dvh; margin: 0; display: grid; place-items: center; padding: 20px; }
  .gateway section { width: min(100%, 420px); border-top: 3px solid var(--burgundy); }
  .gateway h1 { font-size: 26px; margin: 32px 0 10px; }
  .gateway p { line-height: 1.6; margin: 12px 0; }
  .gateway button { margin: 22px 0 12px; }
</style>
