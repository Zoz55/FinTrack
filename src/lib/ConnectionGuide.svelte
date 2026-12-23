<script lang="ts">
  import { tick } from 'svelte';
  import Icon from './Icon.svelte';
  import consent from './guide/consent.png';
  import access from './guide/access.png';

  let { endpoint }: { endpoint: string } = $props();
  const steps = ['Add server', 'Choose DCR', 'Authorize', 'Verify'];
  const example = 'How much have I spent this month?';
  const screenshots = [
    { src: consent, alt: 'FinTrack consent screen with the account email at the top and Connect ChatGPT at the bottom right.' },
    { src: access, alt: 'FinTrack showing Connected · Read only, with Enable changes and Revoke ChatGPT access below.' }
  ];
  let modal: HTMLDialogElement;
  let body: HTMLDivElement;
  let step = $state(0);
  let status = $state('');

  async function go(index: number) {
    step = index;
    status = '';
    await tick();
    body.scrollTop = 0;
  }
  function start() {
    void go(0);
    modal.showModal();
  }
  async function copy(value: string) {
    const current = step;
    try {
      await navigator.clipboard.writeText(value);
      if (step === current) status = current === 0 ? 'MCP URL copied' : 'Question copied';
    } catch { status = 'Select the text above to copy it manually.'; }
  }
</script>

<button class="secondary-button launch" aria-haspopup="dialog" onclick={start}>
  <Icon name="file" size={16} /> How to connect
</button>

<dialog bind:this={modal} aria-labelledby="guide-title">
  <header>
    <div class="heading">
      <h2 id="guide-title">Connect FinTrack to ChatGPT</h2>
      <button class="icon-button" aria-label="Close guide" onclick={() => modal.close()}><Icon name="close" /></button>
    </div>
    <nav aria-label="Connection steps">
      {#each steps as label, i}
        <button aria-current={i === step ? 'step' : undefined} aria-label={`Step ${i + 1}. ${label}`} onclick={() => go(i)}>
          <span>{i + 1}</span>{label}
        </button>
      {/each}
    </nav>
  </header>

  <div class="guide-body" bind:this={body}>
    {#key step}
      <div class="instructions">
        <p class="eyebrow">{step < 2 ? 'IN CHATGPT' : 'IN FINTRACK'} · STEP {step + 1} OF 4</p>
        {#if step === 0}
          <h3>Add a custom MCP server</h3>
          <p>Open <a href="https://chatgpt.com/plugins" target="_blank" rel="noopener noreferrer">ChatGPT Plugins ↗</a> in your account. Select <strong>+ → Add custom MCP server</strong>.</p>
          <p>Name it <strong>FinTrack</strong>, add a short description and paste this URL under <strong>Connection</strong>.</p>
          <div class="copy">
            <code>{endpoint}</code>
            <button class="secondary-button small" onclick={() => copy(endpoint)}><Icon name="file" size={15} /> Copy MCP URL</button>
          </div>
          <details>
            <summary>Can’t find the add option?</summary>
            <p>Try ChatGPT on the web. Your account or workspace must allow custom MCP servers.</p>
          </details>
        {:else if step === 1}
          <h3>Let ChatGPT register for you</h3>
          <p>Choose <strong>OAuth</strong>. Under <strong>Registration method</strong>, select <strong>Dynamic Client Registration (DCR)</strong>.</p>
          <p>ChatGPT creates your client ID. You don’t need to enter an ID or secret. If asked for a scope, use <code>openid</code>.</p>
          <p>Read the warning. If you agree, select <strong>Create as a plugin</strong>, review the tools and install it.</p>
          <details>
            <summary>DCR unavailable or asking for an ID?</summary>
            <p>Check that the URL ends in <code>/mcp</code>. Refresh the server details or start a new setup. Switch from <strong>User-Defined OAuth Client</strong> to <strong>DCR</strong>. Never use someone else’s credentials.</p>
          </details>
        {:else if step === 2}
          <h3>Check the account</h3>
          <p>In ChatGPT, connect the FinTrack plugin. When FinTrack opens, sign in and check the email at the top.</p>
          <p>Select <strong>Connect ChatGPT</strong> only if you started the request. This lets ChatGPT read your ledger, including transaction notes.</p>
          <p>If you see the wrong account, sign out and restart the connection.</p>
        {:else}
          <h3>Try a question</h3>
          <p>Return to <strong>Backup &amp; data → ChatGPT</strong>. Choose <strong>Refresh access</strong> if needed. Look for <strong>Connected</strong>.</p>
          <p>In a new ChatGPT chat, type <strong>@</strong>, choose <strong>FinTrack</strong> and ask something like this.</p>
          <div class="copy">
            <span>{example}</span>
            <button class="secondary-button small" onclick={() => copy(example)}>Copy question</button>
          </div>
          <p>New connections start read-only. Choose <strong>Enable changes</strong> only if you want to approve expenses, corrections or plan updates in chat.</p>
        {/if}
        {#if status}<p role="status">{status}</p>{/if}
      </div>

      <figure>
        {#if step < 2}
          <figcaption>ChatGPT · Example</figcaption>
          <div class="mock" aria-hidden="true">
            {#if step === 0}
              <div class="mock-top">Plugins <span>+</span></div>
              <div class="selection"><Icon name="plus" size={16}/> Add custom MCP server</div>
              <small>Name</small><div class="field">FinTrack</div>
              <small>Description</small><div class="field">Track my spending and budget</div>
              <small>MCP server URL</small><div class="field accent">{endpoint}</div>
            {:else}
              <div class="mock-top">Authentication</div>
              <div class="field">OAuth <span>⌄</span></div>
              <small>Registration method</small>
              <div class="field accent">Dynamic Client Registration (DCR) <span>⌄</span></div>
              <div class="options">
                <div>User-Defined OAuth Client</div>
                <div class="selection"><Icon name="check" size={16}/> Dynamic Client Registration (DCR)</div>
                <div>Client ID Metadata Document</div>
              </div>
            {/if}
          </div>
        {:else}
          {@const shot = screenshots[step - 2]}
          <figcaption>FinTrack · Sample account</figcaption>
          <a class="screenshot" href={shot.src} target="_blank" rel="noopener noreferrer">
            <img src={shot.src} alt={shot.alt} />
            <span>View full size ↗</span>
          </a>
        {/if}
      </figure>
    {/key}
  </div>
  <footer>
    <span role="status">Step {step + 1} of {steps.length} · {steps[step]}</span>
    <button class="secondary-button" disabled={step === 0} onclick={() => go(step - 1)}>Back</button>
    <button class="primary-button" onclick={() => step === steps.length - 1 ? modal.close() : go(step + 1)}>
      {step === steps.length - 1 ? 'Done' : 'Next'}
      <Icon name={step === steps.length - 1 ? 'check' : 'chevron'} size={15} />
    </button>
  </footer>
</dialog>

<style>
  .launch { gap: 7px; font-size: 12px; }
  dialog { width: min(850px, calc(100% - 28px)); max-width: none; max-height: min(92dvh, 760px); overflow: hidden; padding: 0; }
  dialog[open] { display: flex; flex-direction: column; height: min(690px, 92dvh); }
  :global(body:has(dialog[open])) { overflow: hidden; }
  dialog::backdrop { background: #040508cf; }
  header, footer { padding: 18px 28px; flex: none; }
  header { border-bottom: 1px solid var(--border); padding-bottom: 0; }
  .heading, footer, .mock-top, .field, .selection { display: flex; align-items: center; gap: 10px; }
  .heading, .field, .mock-top { justify-content: space-between; }
  .heading h2 { font-size: 21px; margin: 0; letter-spacing: -.5px; }
  .icon-button { flex: none; width: 38px; height: 38px; }
  nav { display: grid; grid-template-columns: repeat(4,1fr); margin-top: 12px; gap: 6px; }
  nav button { display: flex; align-items: center; justify-content: center; gap: 8px; padding: 12px 0; color: var(--muted); background: transparent; border-bottom: 2px solid transparent; font-size: 12px; font-weight: 600; }
  nav button[aria-current] { border-color: var(--gold); color: var(--gold); }
  nav button span, .mock-top span { display: grid; place-items: center; border: 1px solid var(--border); border-radius: 50%; width: 23px; height: 23px; }
  nav button[aria-current] span { background: var(--gold); color: var(--canvas); }
  .guide-body { display: grid; flex: 1; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); overflow-y: auto; overscroll-behavior: contain; overflow-wrap: anywhere; }
  .instructions, figure { padding: 28px; }
  .instructions { align-self: center; }
  .instructions p:not(.eyebrow), .copy { font-size: 14px; color: var(--muted); line-height: 1.6; margin: 14px 0 0; }
  .instructions h3 { color: var(--ink); font-size: 24px; line-height: 1.15; letter-spacing: -.6px; }
  strong, code { color: var(--ink); }
  a, summary { color: var(--gold); font-weight: 600; }
  a:hover { text-decoration: underline; }
  summary { cursor: pointer; margin-top: 18px; font-size: 13px; }
  .copy { padding: 14px; border: 1px solid var(--border); background: var(--surface-raised); border-radius: 10px; }
  .copy code, .copy span { display: block; user-select: all; margin-bottom: 10px; font-size: 13px; }
  figure { display: flex; flex-direction: column; justify-content: center; align-items: center; margin: 0; background: var(--canvas); }
  figcaption { color: var(--muted); font-size: 11px; margin-bottom: 12px; }
  .mock { background: #181818; border: 1px solid #393939; border-radius: 14px; width: 100%; color: #f0f0f0; padding: 18px; font-size: 13px; line-height: 1.45; }
  .mock-top { font-weight: 600; font-size: 15px; margin-bottom: 10px; }
  .mock-top span { background: #363636; font-size: 17px; }
  .mock small { display: block; margin: 16px 0 5px; font-size: 12px; font-weight: 600; }
  .field, .options { padding: 10px; border-radius: 9px; border: 1px solid #454545; background: #2a2a2a; }
  .field.accent { border-color: var(--gold); }
  .options { padding: 5px; margin-top: 7px; font-size: 12px; }
  .options > div, .selection { padding: 10px; }
  .selection { color: #ffe1a9; background: #443825; border-radius: 6px; }
  .screenshot { display: grid; text-align: center; gap: 12px; font-size: 12px; width: 100%; }
  img { width: 100%; height: auto; }
  footer { border-top: 1px solid var(--border); }
  footer span { margin-right: auto; font-size: 12px; color: var(--muted); }
  footer button.primary-button, footer button.secondary-button { margin: 0; min-height: 42px; font-size: 12px; }
  @media(prefers-reduced-motion: reduce) { button, nav button span { transition: none; } }
  @media(max-width: 700px) {
    dialog[open] { width: calc(100% - 16px); height: 96dvh; max-height: 96dvh; }
    header, footer { padding: 10px 15px; }
    header { padding-bottom: 0; }
    .heading h2 { font-size: 17px; }
    nav { margin-top: 2px; }
    nav button { flex-direction: column; gap: 4px; font-size: 10px; padding: 8px 0; }
    .guide-body { display: block; }
    .instructions, figure { padding: 20px; }
    .instructions h3 { font-size: 21px; }
    .instructions p:not(.eyebrow) { font-size: 13px; margin-top: 10px; }
    .mock, .screenshot { max-width: 370px; }
    footer button { padding: 10px 14px; }
    footer span { font-size: 10px; }
  }
  @media(max-height: 450px) {
    nav { display: none; }
    header, footer { padding-top: 5px; padding-bottom: 5px; }
  }
</style>
