<script lang="ts">
  import ConnectionGuide from './ConnectionGuide.svelte';
  let { connected, writes, permissionBusy, permissionError, toggleAccess, revoke, chatClient }: {
    connected: boolean | null; writes: boolean | null; permissionBusy: boolean; permissionError: string;
    toggleAccess: () => Promise<void>; revoke: () => Promise<void>; chatClient: string | null;
  } = $props();
  const endpoint = location.origin + '/mcp';
  let copied = $state('');
  async function copyEndpoint() {
    try { await navigator.clipboard.writeText(endpoint); copied = 'MCP URL copied'; }
    catch { copied = 'Select and copy the URL above.'; }
  }
</script>

<section class="panel backup-card chat" aria-labelledby="chat-title">
  <div class="chat-heading">
    <div>
      <p class="eyebrow">ACCOUNT CONNECTION</p>
      <h2 id="chat-title">ChatGPT</h2>
    </div>
    <ConnectionGuide {endpoint} />
  </div>
  {#if permissionError}
    <p role="alert">{permissionError}</p>
  {:else if connected === null}
    <p role="status">Checking your connection…</p>
  {:else if connected}
    <p><strong>Connected · {writes ? 'Changes enabled' : 'Read only'}</strong></p>
    <p>ChatGPT can read this account’s ledger, including transaction notes.
      {writes ? 'Review each expense, correction or plan change before confirming in ChatGPT.' : 'Enable changes to add or correct expenses and revise your plan after review.'}</p>
    {#if chatClient}<p>OAuth client ID <code>{chatClient}</code></p>{/if}
  {:else}
    <p>Connect your own ChatGPT account to this ledger. Access starts read-only.</p>
    <p>Choose OAuth and <strong>Dynamic Client Registration (DCR)</strong> in ChatGPT. Open the guide for screenshots and setup help.</p>
  {/if}
  <div class="endpoint">
    <code>{endpoint}</code>
    <button class="secondary-button small" onclick={copyEndpoint}>Copy MCP URL</button>
  </div>
  {#if copied}<p role="status">{copied}</p>{/if}
  <div class="dialog-actions">
    <button class="secondary-button" disabled={permissionBusy} onclick={toggleAccess}>
      {connected !== true || writes === null ? 'Refresh access' : writes ? 'Disable changes' : 'Enable changes'}
    </button>
    {#if connected}
      <button class="text-button" disabled={permissionBusy} onclick={revoke}>Revoke ChatGPT access</button>
    {/if}
  </div>
</section>

<style>
  .chat { margin-top: 22px; overflow-wrap: anywhere; }
  .chat p + p { margin-top: 8px; }
  .chat strong { color: var(--ink); }
  .chat-heading { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; margin-bottom: 14px; }
  .chat-heading h2 { margin: 0; }
  .endpoint, .dialog-actions { display: flex; align-items: center; justify-content: flex-start; flex-wrap: wrap; gap: 12px; margin-top: 16px; }
  .endpoint { background: var(--surface-raised); padding: 12px 16px; border-radius: 9px; justify-content: space-between; }
  code { user-select: all; font-size: 12px; color: var(--ink); }
</style>
