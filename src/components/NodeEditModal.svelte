<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { readTextFromClipboard } from '../lib/clipboard';

  export type NodeEditMode = 'add-above' | 'add-below' | 'add-child' | 'rename';

  interface Props {
    mode: NodeEditMode;
    targetText: string;
    internalClipboardCount: number;
    onClose: () => void;
    onSave: (text: string) => void;
    onPasteInternalNodes: () => void;
  }

  let {
    mode,
    targetText,
    internalClipboardCount,
    onClose,
    onSave,
    onPasteInternalNodes,
  }: Props = $props();

  let value = $state(untrack(() => (mode === 'rename' ? targetText : '')));
  let clipboardError = $state('');
  let inputEl: HTMLInputElement | undefined = $state();

  const title = $derived(
    mode === 'add-child'
      ? 'Neues Kind'
      : mode === 'add-above'
        ? 'Neuer Knoten drüber'
        : mode === 'add-below'
          ? 'Neuer Knoten drunter'
          : 'Knoten bearbeiten',
  );

  const contextLabel = $derived(
    mode === 'add-child' ? 'Unter' : mode === 'add-above' ? 'Über' : 'Unterhalb von',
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

  async function handlePasteSystemText() {
    clipboardError = '';
    const text = await readTextFromClipboard();
    if (text === null) {
      clipboardError = 'Browser verweigert direkten Zwischenablage-Zugriff. Bitte manuell einfügen.';
      inputEl?.focus();
      return;
    }
    const cleaned = text.trim();
    if (!cleaned) {
      clipboardError = 'System-Zwischenablage ist leer.';
      return;
    }
    value = value ? `${value} ${cleaned}` : cleaned;
    inputEl?.focus();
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
          {contextLabel}: <strong>{targetText}</strong>
        </div>

        {#if internalClipboardCount > 0}
          <button
            type="button"
            class="btn-internal-paste"
            onclick={onPasteInternalNodes}
          >
            📋 {internalClipboardCount} {internalClipboardCount === 1 ? 'Knoten' : 'Knoten'} hier einfügen
          </button>
        {/if}
      {/if}

      <div class="input-row">
        <input
          bind:this={inputEl}
          type="text"
          class="text-input"
          placeholder="Knotentext eingeben…"
          bind:value
        />
        <button
          type="button"
          class="btn-text-paste"
          onclick={handlePasteSystemText}
          title="Text aus System-Zwischenablage einfügen"
        >
          Text einfügen
        </button>
      </div>

      {#if clipboardError}
        <div class="clipboard-hint">{clipboardError}</div>
      {/if}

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

  .btn-internal-paste {
    min-height: 48px;
    padding: 10px 14px;
    border-radius: 12px;
    border: 2px solid #0f766e;
    background: #f0fdfa;
    color: #0f766e;
    font-size: 15px;
    font-weight: 700;
    cursor: pointer;
    text-align: center;
  }

  .input-row {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .btn-text-paste {
    align-self: flex-start;
    min-height: 36px;
    padding: 4px 10px;
    border: 1px solid #cbd5e1;
    border-radius: 8px;
    background: #f8fafc;
    color: #475569;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }

  .clipboard-hint {
    font-size: 12px;
    color: #b45309;
    background: #fffbeb;
    border: 1px solid #fde68a;
    border-radius: 8px;
    padding: 6px 10px;
  }
</style>
