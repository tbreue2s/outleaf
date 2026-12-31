<script lang="ts">
  import { parseMarkdown } from '../lib/parser';
  import type { ParseResult } from '../lib/types';

  interface Props {
    onClose: () => void;
    onCreate: (result: ParseResult) => void;
  }

  let { onClose, onCreate }: Props = $props();

  let markdownInput = $state('');
  let fallbackTitle = $state('Neue Mindmap');

  const preview = $derived.by(() => {
    if (!markdownInput.trim()) {
      return { ok: false as const, error: '' };
    }
    try {
      const result = parseMarkdown(markdownInput, fallbackTitle);
      return { ok: true as const, result };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : 'Ungültige Eingabe.',
      };
    }
  });

  function handleSubmit(e: Event) {
    e.preventDefault();
    if (preview.ok) {
      onCreate(preview.result);
    }
  }
</script>

<div class="modal-backdrop" role="presentation" onclick={onClose}>
  <div
    class="modal-card"
    role="dialog"
    aria-modal="true"
    aria-labelledby="new-map-title"
    tabindex="-1"
    onclick={(e) => e.stopPropagation()}
    onkeydown={(e) => e.key === 'Escape' && onClose()}
  >
    <div class="modal-header">
      <h2 id="new-map-title">Neue Mindmap aus Markdown</h2>
      <button type="button" class="icon-close-btn" aria-label="Schließen" onclick={onClose}>
        ✕
      </button>
    </div>

    <form onsubmit={handleSubmit} class="modal-body">
      <label class="field-label" for="md-input">
        Markdown-Outliner einfügen (Zeile 1 = Root, darunter <code>- </code> mit je 2 Spaces)
      </label>
      <textarea
        id="md-input"
        class="md-textarea"
        rows="8"
        placeholder={`Elektroauto-Vergleich\n- Aktiv\n  - Skoda Elroq\n    - Länge: 4,49 m\n- Aussortiert\n  - VW e-Golf`}
        bind:value={markdownInput}
      ></textarea>

      {#if preview.ok && !preview.result.hasExplicitRoot}
        <div class="fallback-box">
          <label class="field-label" for="fallback-title">
            Kein Root in Zeile 1 erkannt – Titel festlegen:
          </label>
          <input
            id="fallback-title"
            type="text"
            class="text-input"
            bind:value={fallbackTitle}
            placeholder="Neue Mindmap"
          />
        </div>
      {/if}

      {#if preview.ok}
        <div class="preview-box">
          <div class="preview-row">
            <span>Erkannter Root:</span>
            <strong>{preview.result.root.text}</strong>
          </div>
          <div class="preview-row">
            <span>Knoten gesamt:</span>
            <strong>{preview.result.nodeCount}</strong>
          </div>
          {#if preview.result.warnings.length > 0}
            <ul class="warning-list">
              {#each preview.result.warnings as w}
                <li>⚠ {w.message}</li>
              {/each}
            </ul>
          {/if}
        </div>
      {:else if preview.error}
        <div class="error-box">{preview.error}</div>
      {/if}

      <div class="modal-actions">
        <button type="button" class="btn-secondary" onclick={onClose}>Abbrechen</button>
        <button type="submit" class="btn-primary" disabled={!preview.ok}>
          Mindmap anlegen
        </button>
      </div>
    </form>
  </div>
</div>

<style>
  .fallback-box {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 10px 12px;
    border-radius: 12px;
    background: #f1f5f9;
  }

  .preview-box {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 10px 12px;
    border-radius: 12px;
    background: #f0fdf4;
    border: 1px solid #bbf7d0;
    font-size: 14px;
    color: #14532d;
  }

  .preview-row {
    display: flex;
    justify-content: space-between;
    gap: 12px;
  }

  .warning-list {
    margin: 4px 0 0;
    padding-left: 16px;
    color: #92400e;
    font-size: 13px;
  }

  .error-box {
    padding: 10px 12px;
    border-radius: 12px;
    background: #fef2f2;
    border: 1px solid #fecaca;
    color: #991b1b;
    font-size: 14px;
  }
</style>
