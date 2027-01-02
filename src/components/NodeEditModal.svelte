<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { readTextFromClipboard } from '../lib/clipboard';

  export type NodeEditMode = 'add-above' | 'add-below' | 'add-child' | 'rename';

  interface Props {
    mode: NodeEditMode;
    targetText: string;
    isRoot: boolean;
    hasClipboardMarkdown: boolean;
    onClose: () => void;
    onSave: (text: string, activeMode: NodeEditMode) => void;
    onPasteMarkdownNodes: (activeMode: 'add-above' | 'add-below' | 'add-child') => void;
  }

  let {
    mode,
    targetText,
    isRoot,
    hasClipboardMarkdown,
    onClose,
    onSave,
    onPasteMarkdownNodes,
  }: Props = $props();

  let activeMode = $state<NodeEditMode>(untrack(() => mode));
  let value = $state(untrack(() => (mode === 'rename' ? targetText : '')));
  let clipboardError = $state('');
  let inputEl: HTMLTextAreaElement | undefined = $state();

  const title = $derived(
    activeMode === 'add-child'
      ? 'Neues Kind'
      : activeMode === 'add-above'
        ? 'Neuer Knoten drüber'
        : activeMode === 'add-below'
          ? 'Neuer Knoten drunter'
          : 'Knoten bearbeiten',
  );

  const contextLabel = $derived(
    activeMode === 'add-child' ? 'Unter' : activeMode === 'add-above' ? 'Über' : 'Unterhalb von',
  );

  const openedAt = performance.now();

  function handleBackdropClick() {
    if (performance.now() - openedAt < 350) return;
    onClose();
  }

  onMount(() => {
    requestAnimationFrame(() => {
      inputEl?.focus();
      if (activeMode === 'rename') {
        inputEl?.select();
      }
    });
  });

  function handleSubmit(e: Event) {
    e.preventDefault();
    const trimmed = value.trim();
    if (!trimmed) return;
    onSave(trimmed, activeMode);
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
    value = value ? `${value}\n${cleaned}` : cleaned;
    inputEl?.focus();
  }
</script>

<div class="modal-backdrop" role="presentation" onclick={handleBackdropClick}>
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
      {#if activeMode !== 'rename'}
        <div class="mode-switcher" role="tablist" aria-label="Einfügeposition">
          <button
            type="button"
            role="tab"
            aria-selected={activeMode === 'add-child'}
            class={['mode-tab', activeMode === 'add-child' && 'is-active']}
            onclick={() => (activeMode = 'add-child')}
          >
            ↳ Kind
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeMode === 'add-above'}
            disabled={isRoot}
            class={['mode-tab', activeMode === 'add-above' && 'is-active']}
            onclick={() => (activeMode = 'add-above')}
          >
            ↑ Drüber
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeMode === 'add-below'}
            disabled={isRoot}
            class={['mode-tab', activeMode === 'add-below' && 'is-active']}
            onclick={() => (activeMode = 'add-below')}
          >
            ↓ Drunter
          </button>
        </div>

        <div class="context-pill">
          {contextLabel}: <strong>{targetText}</strong>
        </div>

        {#if hasClipboardMarkdown}
          <button
            type="button"
            class="btn-internal-paste"
            onclick={() => {
              if (activeMode !== 'rename') {
                onPasteMarkdownNodes(activeMode);
              }
            }}
          >
            📋 Aus Zwischenablage hier einfügen
          </button>
        {/if}
      {/if}

      <div class="input-row">
        <textarea
          bind:this={inputEl}
          class="text-input node-textarea"
          rows="3"
          placeholder="Knotentext eingeben…"
          bind:value
          onkeydown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              e.preventDefault();
              const trimmed = value.trim();
              if (trimmed) onSave(trimmed, activeMode);
            }
          }}
        ></textarea>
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
  .mode-switcher {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 6px;
    padding: 4px;
    border-radius: 12px;
    background: #f1f5f9;
  }

  .mode-tab {
    min-height: 40px;
    border: none;
    border-radius: 9px;
    background: transparent;
    color: #475569;
    font-size: 13px;
    font-weight: 700;
    cursor: pointer;
  }

  .mode-tab.is-active {
    background: #ffffff;
    color: #0f766e;
    box-shadow: 0 2px 6px rgba(15, 23, 42, 0.08);
  }

  .mode-tab:disabled {
    opacity: 0.35;
    cursor: not-allowed;
  }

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

  .node-textarea {
    min-height: 84px;
    resize: vertical;
    line-height: 1.4;
    font-family: inherit;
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
