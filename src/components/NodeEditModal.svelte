<script lang="ts">
  import { onMount, untrack } from 'svelte';

  export type NodeEditMode = 'add-child' | 'add-sibling' | 'rename';

  interface Props {
    mode: NodeEditMode;
    targetText: string;
    onClose: () => void;
    onSave: (text: string) => void;
  }

  let { mode, targetText, onClose, onSave }: Props = $props();

  let value = $state(untrack(() => (mode === 'rename' ? targetText : '')));
  let inputEl: HTMLInputElement | undefined = $state();

  const title = $derived(
    mode === 'add-child'
      ? 'Neues Kind'
      : mode === 'add-sibling'
        ? 'Neuer Geschwisterknoten'
        : 'Knoten bearbeiten',
  );

  onMount(() => {
    requestAnimationFrame(() => {
      inputEl?.focus();
      if (mode === 'rename') {
        inputEl?.select();
      }
    });
  });

  function handleSubmit(e: Event) {
    e.preventDefault();
    const trimmed = value.trim();
    if (!trimmed) return;
    onSave(trimmed);
  }
</script>

<div class="modal-backdrop" role="presentation" onclick={onClose}>
  <div
    class="modal-card"
    role="dialog"
    aria-modal="true"
    aria-labelledby="node-edit-title"
    tabindex="-1"
    onclick={(e) => e.stopPropagation()}
    onkeydown={(e) => e.key === 'Escape' && onClose()}
  >
    <div class="modal-header">
      <h2 id="node-edit-title">{title}</h2>
      <button type="button" class="icon-close-btn" aria-label="Schließen" onclick={onClose}>
        ✕
      </button>
    </div>

    <form onsubmit={handleSubmit} class="modal-body">
      {#if mode !== 'rename'}
        <div class="context-pill">
          {mode === 'add-child' ? 'Unter' : 'Nach'}: <strong>{targetText}</strong>
        </div>
      {/if}

      <input
        bind:this={inputEl}
        type="text"
        class="text-input"
        placeholder="Knotentext eingeben…"
        bind:value
      />

      <div class="modal-actions">
        <button type="button" class="btn-secondary" onclick={onClose}>Abbrechen</button>
        <button type="submit" class="btn-primary" disabled={!value.trim()}>
          Speichern
        </button>
      </div>
    </form>
  </div>
</div>

<style>
  .context-pill {
    padding: 8px 12px;
    border-radius: 10px;
    background: #f1f5f9;
    font-size: 13px;
    color: #334155;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
