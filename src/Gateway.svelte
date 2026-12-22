<script lang="ts">
  import { onMount } from 'svelte';
  import { registerSW } from 'virtual:pwa-register';
  import { createClient, type Session } from '@supabase/supabase-js';
  import App from './App.svelte';
  import Consent from './lib/Consent.svelte';
  import { CloudLedger, readLegacyLedger, downloadBackup } from './lib/storage';
  import { confirmationNotice, requestConfirmation } from './lib/registration';
  import { createTabAuthStorage } from './lib/session-storage';

  async function rescue() {
    try { downloadBackup(await readLegacyLedger()); }
    catch (e) { error = e instanceof Error ? e.message : 'Unable to read the old browser ledger.'; }
  }
  const authorizationId = new URLSearchParams(location.search).get('authorization_id');
  let chatClient = $state<string | null>(null);
  let connected = $state<boolean | null>(null);
  let writes = $state<boolean | null>(null);
  let permissionBusy = $state(false);
  let permissionError = $state('');
  async function permissions(enabled?: boolean) {
    if (!client || permissionBusy) return false;
    permissionBusy = true;
    permissionError = '';
    const owner = session?.user.id;
    try {
      const { data: registered, error: configError } = await client.rpc('fintrack_mcp_client_id');
      if (owner !== session?.user.id) return false;
      if (configError || (registered !== null && typeof registered !== 'string')) throw new Error();
      chatClient = registered;
      if (!chatClient) { connected = false; writes = false; return enabled === undefined; }
      const { data: grants, error: grantError } = await client.auth.oauth.listGrants();
      if (owner !== session?.user.id) return false;
      if (grantError || !grants) throw new Error();
      connected = grants.some(grant => grant.client.id === registered);
      if (enabled === true && !connected) return false;
      const { data, error } = await client.rpc('fintrack_mcp_permissions', enabled === undefined ? {} : {enabled});
      if (owner !== session?.user.id) return false;
      if (error || typeof data !== 'boolean') throw new Error();
      writes = data;
      return true;
    } catch {
      connected = null;
      writes = null;
      permissionError = 'Could not verify ChatGPT permissions. Check the server configuration and try again.';
      return false;
    } finally { permissionBusy = false; }
  }
  $effect(() => {
    const owner = session?.user.id;
    chatClient = connected = writes = null;
    if (!owner || authorizationId) return;
    const refresh = () => { void permissions(); };
    const timer = setTimeout(refresh, 0);
    window.addEventListener('focus', refresh);
    return () => { clearTimeout(timer); window.removeEventListener('focus', refresh); };
  });
  async function toggleAccess() {
    if (writes === null || (!connected && !writes)) { await permissions(); return; }
    if (!writes && !confirm('Allow your linked ChatGPT client to post or correct expenses and revise plans after review? Review the details before confirming each change in ChatGPT.')) return;
    await permissions(!writes);
  }
  async function revoke() {
    if (!client || !chatClient || !confirm('Revoke ChatGPT access to FinTrack?')) return;
    const registered = chatClient;
    const disabled = await permissions(false);
    if (!disabled || chatClient !== registered) { alert('Could not disable changes. Check your account and retry.'); return; }
    const result = await client.auth.oauth.revokeGrant({clientId: registered});
    await permissions();
    alert(result.error ? 'Could not confirm full revocation. Check your account and retry.' :
      'Access revoked. Existing access tokens may work until they expire.');
  }

  const url = import.meta.env.VITE_SUPABASE_URL ?? '';
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '';
  const configured = /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(url) && key?.startsWith('sb_publishable_');
  const storageKey = configured ? 'fintrack-auth-' + new URL(url).hostname.split('.')[0] : 'fintrack-auth';
  const authStorage = createTabAuthStorage(storageKey);
  const client = configured ? createClient(url, key, {
    auth: { persistSession: true, storage: authStorage, storageKey, detectSessionInUrl: false, autoRefreshToken: true }
  }) : null;
  let session = $state.raw<Session | null>(null);
  let sessionReady = $state(!client);
  let email = $state('');
  let password = $state('');
  let repeat = $state('');
  const confirmation = confirmationNotice(location.hash);
  let mode = $state<'login' | 'signup' | 'confirm'>(
    !confirmation && /^\/signup\/?$/.test(location.pathname) ? 'signup' : 'login'
  );
  if (confirmation) history.replaceState(null, '', location.pathname + location.search);
  let notice = $state(confirmation);
  let retryIn = $state(0);
  $effect(() => {
    if (retryIn < 1) return;
    const timer = setTimeout(() => retryIn--, 1000);
    return () => clearTimeout(timer);
  });
  let error = $state('');
  let busy = $state(false);
  let updateReady = $state(false);
  const updateSW = registerSW({ onNeedRefresh() { updateReady = true; } });

  onMount(() => {
    const listener = client?.auth.onAuthStateChange((_event, value) => { session = value; sessionReady = true; });
    return () => listener?.data.subscription.unsubscribe();
  });
  function switchTo(next: typeof mode) {
    if (next !== 'confirm' && !authorizationId && /^\/(signup\/?)?$/.test(location.pathname)) {
      history.replaceState(null, '', next === 'signup' ? '/signup' : '/');
    }
    mode = next;
    password = repeat = error = notice = '';
  }
  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!client || busy || (mode === 'confirm' && retryIn)) return;
    error = notice = ''; busy = true;
    try {
      if (mode !== 'login') {
        const resend = mode === 'confirm';
        error = await requestConfirmation(client.auth, resend ? {email} : {email, password, repeat});
        if (!error) {
          switchTo('confirm');
          retryIn = 60;
          if (resend) notice = 'Another confirmation was requested. Use the latest email.';
        }
        return;
      }
      const result = await client.auth.signInWithPassword({ email: email.trim(), password });
      if (result.error?.code === 'email_not_confirmed') switchTo('confirm');
      else if (result.error) error = 'Sign-in failed. Check your email, password and connection.';
    } catch { error = 'Could not reach Supabase. Try again when connected.'; }
    finally {
      if (mode !== 'signup') password = repeat = '';
      busy = false;
    }
  }
  async function logout() {
    session = null;
    try { await client?.auth.stopAutoRefresh(); await client?.auth.signOut({ scope: 'local' }); }
    finally { authStorage.clearSession(); location.replace('/'); }
  }
  const store = new CloudLedger((name, params) => client!.rpc(name, params));
</script>

{#if updateReady}
  <div class="update-banner"><span>Finish your changes before updating.</span>
    <button class="text-button" onclick={() => updateSW(true)}>Update app</button>
  </div>
{/if}
{#if session && client}
  {#key session.user.id}
    {#if authorizationId}
      <Consent {client} {session} {authorizationId} {logout} />
    {:else}
      <App {store} email={session.user.email ?? ''} {logout} {revoke} {connected}
        {writes} {permissionBusy} {permissionError} {toggleAccess} />
    {/if}
  {/key}
{:else}
  <main class="gateway">
    <section class="panel backup-card">
      <div class="brand"><span class="brand-mark">f<span>↗</span></span>fintrack<span class="brand-dot">.</span></div>
      {#if client && !sessionReady}
        <h1>Checking your session</h1>
        <p role="status">Opening your private ledger…</p>
      {:else if client}
        {#if mode !== 'confirm'}
          <div class="auth-options" role="group" aria-label="Account access">
            <button type="button" aria-pressed={mode === 'login'} disabled={busy} onclick={() => mode !== 'login' && switchTo('login')}>Sign in</button>
            <button type="button" aria-pressed={mode === 'signup'} disabled={busy} onclick={() => mode !== 'signup' && switchTo('signup')}>Sign up</button>
          </div>
        {/if}
        <h1>{mode === 'login' ? 'Sign in to FinTrack' : mode === 'signup' ? 'Create your account' : 'Check your email'}</h1>
        {#if mode === 'confirm'}
          <p role="status">If <strong>{email.trim()}</strong> needs confirmation, open the link in your inbox or spam folder. Then return here to sign in.</p>
        {:else if mode === 'signup'}
          <p>Start with a private, empty ledger. We’ll email you a link to confirm your address.</p>
        {:else}
          <p>{authorizationId ? 'Sign in to review the ChatGPT request.' : 'Access your private ledger across devices. Your sign-in survives refreshes in this tab. Sign out when finished.'}</p>
        {/if}
        {#if notice}<p class="notice" role="status">{notice}</p>{/if}
        <form onsubmit={submit}>
          {#if mode !== 'confirm'}
            <label class="form-label">Email<input type="email" disabled={busy} required autocomplete="username" bind:value={email} /></label>
            <label class="form-label">Password
              {#if mode === 'signup'}<span>At least 12 characters</span>{/if}
              <input type="password" disabled={busy} required minlength={mode === 'signup' ? 12 : 1}
                autocomplete={mode === 'signup' ? 'new-password' : 'current-password'} bind:value={password} />
            </label>
            {#if mode === 'signup'}
              <label class="form-label">Confirm password<input type="password" disabled={busy} required autocomplete="new-password" bind:value={repeat} /></label>
            {/if}
          {/if}
          {#if error}<p class="form-error" role="alert">{error}</p>{/if}
          {#if mode === 'confirm'}
            <button type="button" class="primary-button full-width" disabled={busy} onclick={() => switchTo('login')}>Return to sign in</button>
            <button class="text-button full-width" disabled={busy || retryIn > 0}>{busy ? 'Sending…' : retryIn ? `Resend in ${retryIn}s` : 'Resend confirmation email'}</button>
          {:else}
            <button class="primary-button full-width" disabled={busy}>{mode === 'signup' ? (busy ? 'Creating account…' : 'Create account') : (busy ? 'Signing in…' : 'Sign in')}</button>
          {/if}
        </form>
        {#if !authorizationId && mode === 'login'}
          <details>
            <summary>Moving from the offline app?</summary>
            <p>Download your old records here. After signing in, import them under Backup &amp; data.</p>
            <button class="text-button" disabled={busy} onclick={rescue}>Download old browser records</button>
          </details>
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
  .gateway h1 { font-size: 26px; margin: 22px 0 10px; }
  .auth-options { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 24px; }
  .auth-options button {
    min-height: 46px; border: 1px solid var(--gold); border-radius: 8px;
    font-size: 15px; font-weight: 700; color: var(--gold); background: transparent;
  }
  .auth-options button:hover { background: var(--gold-wash); }
  .auth-options button[aria-pressed="true"] { background: var(--gold); color: var(--canvas); }
  .gateway p { line-height: 1.6; margin: 12px 0; overflow-wrap: anywhere; }
  .gateway .full-width { justify-content: center; min-height: 44px; font-size: 14px; }
  .gateway .text-button { min-height: 44px; font-size: 13px; }
  .gateway details { margin-top: 12px; border-top: 1px solid var(--border); color: var(--muted); font-size: 12px; }
  .gateway summary { cursor: pointer; padding-top: 18px; }
  .gateway .notice { background: var(--gold-wash); border-radius: 8px; padding: 12px; }
  .gateway section { min-width: 0; }
</style>
