<script lang="ts">
  import { tick } from 'svelte';
  import Icon from './Icon.svelte';
  import { categoryKey, categoryName, categoryOptions, defaults, saveCategory } from './categories';
  import type { EntryKind, Ledger } from './finance';

  let { ledger, kind, value = $bindable(), commit, getError }: {
    ledger: Ledger; kind: EntryKind; value: string;
    commit: (transform: (current: Ledger) => Ledger) => Promise<boolean>;
    getError: () => string;
  } = $props();
  const options = $derived(categoryOptions(ledger, kind));
  const label = $derived(kind === 'income' ? 'Income type' : 'Category');
  const item = $derived(label.toLowerCase());
  let adding = $state(false);
  let draft = $state('');
  let message = $state('');
  let error = $state('');
  let saving = $state(false);
  let field = $state<HTMLInputElement>();
  let select: HTMLSelectElement;

  async function open() {
    adding = true;
    draft = message = error = '';
    await tick();
    // Don't allow the enclosing transaction to submit with an unfinished name.
    field?.setCustomValidity('Save the new name or cancel before continuing.');
    field?.focus();
  }
  async function close() {
    adding = false;
    await tick();
    select.focus();
  }
  async function add() {
    if (saving) return;
    error = '';
    try {
      const name = categoryName(draft);
      const key = categoryKey(name);
      const chosen = options.find(option => categoryKey(option) === key) ?? name;
      const known = [...defaults[kind], ...ledger.savedCategories[kind]].some(option => categoryKey(option) === key);
      if (!known) {
        saving = true;
        if (!await commit(current => saveCategory(current, kind, chosen))) {
          error = getError() || 'Could not save the name. Please try again.';
          return;
        }
      }
      value = chosen;
      message = known ? 'Already in your list. Selected.' : 'Saved to your list and selected.';
      await close();
    } catch (e) {
      error = e instanceof Error ? e.message : 'Check the name and try again.';
    } finally { saving = false; }
  }
  function keydown(event: KeyboardEvent) {
    if (event.isComposing) return;
    if (event.key === 'Enter') { event.preventDefault(); void add(); }
    if (event.key === 'Escape') { event.preventDefault(); void close(); }
  }
</script>

<div class="category-picker">
  <div class="picker-row">
    <label class="form-label">{label}
      <select bind:this={select} bind:value disabled={adding} onchange={() => message = ''}>
        {#if !options.includes(value)}<option value={value}>{value}</option>{/if}
        {#each options as name (name)}<option value={name}>{name}</option>{/each}
      </select>
    </label>
    <button type="button" class="secondary-button add" onclick={open} disabled={adding} aria-expanded={adding}>
      <Icon name="plus" size={16} /> Add {item}
    </button>
  </div>
  {#if adding}
    <div class="editor">
      <label class="form-label">New {item}
        <input bind:this={field} bind:value={draft} maxlength="60" autocomplete="off" onkeydown={keydown}
          placeholder={kind === 'expense' ? 'e.g. Pet care' : 'e.g. Consulting'} oninput={() => error = ''} />
      </label>
      {#if error}<p class="form-error" role="alert">{error}</p>{/if}
      <div class="buttons">
        <button type="button" class="text-button" onclick={close}>Cancel</button>
        <button type="button" class="primary-button" onclick={add}>
          {saving ? 'Saving…' : 'Save ' + item}
        </button>
      </div>
    </div>
  {:else if message}
    <p class="saved" role="status"><Icon name="check" size={14} /> {message}</p>
  {/if}
</div>

<style>
  .picker-row { display: flex; align-items: end; gap: 9px; }
  .picker-row label { flex: 1; min-width: 0; }
  .picker-row select { height: 44px; text-overflow: ellipsis; }
  .add { color: var(--gold); min-height: 44px; padding: 10px; font-size: 12px; }
  .editor { background: var(--surface-raised); border: 1px solid var(--border); border-radius: 10px; margin-top: 10px; padding: 14px; }
  .editor label { margin-top: 0; }
  .buttons { display: flex; gap: 20px; justify-content: end; margin-top: 10px; }
  .buttons button { font-size: 12px; min-height: 40px; }
  .form-error { margin: 10px 0 0; overflow-wrap: anywhere; }
  .saved { display: flex; align-items: center; color: var(--gold); font-size: 11px; gap: 6px; margin-top: 8px; }
  @media(max-width: 375px) {
    .picker-row { display: block; }
    .add { margin-top: 8px; width: 100%; }
  }
</style>
