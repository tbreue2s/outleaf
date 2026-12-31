<script lang="ts">
  import { inspectSubtreePaste, resolveSubtreeImport } from '../lib/parser';
  import type { HeadingImportChoice, SubtreeInspection, TreeNode } from '../lib/types';

  interface Props {
    targetNode: TreeNode;
    onClose: () => void;
    onImport: (nodes: TreeNode[]) => void;
  }

  let { targetNode, onClose, onImport }: Props = $props();

  let pasteText = $state('');
  let pendingHeadingInspection: Extract<SubtreeInspection, { kind: 'heading-with-bullets' }> | null =
    $state(null);

  const inspectionState = $derived.by(() => {
    if (!pasteText.trim()) {
      return { ok: false as const, error: '' };
    }
    try {
      const inspection = inspectSubtreePaste(pasteText);
      return { ok: true as const, inspection };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : 'Ungültige Eingabe.',
      };
    }
  });

  function handleSubmit(e: Event) {
    e.preventDefault();
    if (!inspectionState.ok) return;

    const { inspection } = inspectionState;
    if (inspection.kind === 'heading-with-bullets') {
      pendingHeadingInspection = inspection;
      return;
    }

    const nodes = resolveSubtreeImport(inspection);
    onImport(nodes);
  }

  function confirmHeadingChoice(choice: HeadingImportChoice) {
    if (!pendingHeadingInspection) return;
    const nodes = resolveSubtreeImport(pendingHeadingInspection, choice);
    pendingHeadingInspection = null;
    onImport(nodes);
  }
</script>

<div class="modal-backdrop" role="presentation" onclick={onClose}>
  <div
    class="modal-card"
    role="dialog"
    aria-modal="true"
    aria-labelledby="subtree-import-title"
    tabindex="-1"
    onclick={(e) => e.stopPropagation()}
    onkeydown={(e) => e.key === 'Escape' && onClose()}
  >
    <div class="modal-header">
      <h2 id="subtree-import-title">Unterknoten einfügen</h2>
      <button type="button" class="icon-close-btn" aria-label="Schließen" onclick={onClose}>
        ✕
      </button>
    </div>

    {#if pendingHeadingInspection}
      <div class="modal-body">
        <p class="info-text">
          Die erste Zeile enthält keinen Bullet-Marker (<code>- </code>). Wie soll der Text unter
          <strong>„{targetNode.text}“</strong> eingefügt werden?
        </p>

        <button
          type="button"
          class="choice-card"
          onclick={() => confirmHeadingChoice('wrap-heading')}
        >
          <span class="choice-title">
            Als Unterknoten von „{pendingHeadingInspection.headingText}“ einfügen
          </span>
          <span class="choice-preview">
            {targetNode.text} → {pendingHeadingInspection.headingText} → {pendingHeadingInspection.firstBulletText}
          </span>
        </button>

        <button
          type="button"
          class="choice-card"
          onclick={() => confirmHeadingChoice('skip-heading')}
        >
          <span class="choice-title">
            Direkt mit „{pendingHeadingInspection.firstBulletText}“ beginnen
          </span>
          <span class="choice-preview">
            {targetNode.text} → {pendingHeadingInspection.firstBulletText}
          </span>
        </button>

        <div class="modal-actions">
          <button
            type="button"
            class="btn-secondary"
            onclick={() => (pendingHeadingInspection = null)}
          >
            Zurück
          </button>
        </div>
      </div>
    {:else}
      <form onsubmit={handleSubmit} class="modal-body">
        <div class="target-pill">
          Zielknoten: <strong>{targetNode.text}</strong>
        </div>
        <p class="hint-text">
          Bestehende Unterknoten bleiben erhalten; neue Knoten werden hinten angehängt.
        </p>

        <textarea
          class="md-textarea"
          rows="7"
          placeholder={`- Neuer Unterpunkt\n  - Detail 1\n  - Detail 2`}
          bind:value={pasteText}
        ></textarea>

        {#if inspectionState.ok}
          {#if inspectionState.inspection.kind === 'heading-only'}
            <div class="preview-box">
              Einzelner neuer Unterknoten:
              <strong>{targetNode.text} → {inspectionState.inspection.headingText}</strong>
            </div>
          {:else if inspectionState.inspection.warnings.length > 0}
            <ul class="warning-list">
              {#each inspectionState.inspection.warnings as w}
                <li>⚠ {w.message}</li>
              {/each}
            </ul>
          {/if}
        {:else if inspectionState.error}
          <div class="error-box">{inspectionState.error}</div>
        {/if}

        <div class="modal-actions">
          <button type="button" class="btn-secondary" onclick={onClose}>Abbrechen</button>
          <button type="submit" class="btn-primary" disabled={!inspectionState.ok}>
            Anhängen
          </button>
        </div>
      </form>
    {/if}
  </div>
</div>

<style>
  .target-pill {
    padding: 8px 12px;
    border-radius: 10px;
    background: #f1f5f9;
    font-size: 14px;
    color: #0f172a;
  }

  .hint-text,
  .info-text {
    margin: 0;
    font-size: 13px;
    line-height: 1.45;
    color: #475569;
  }

  .choice-card {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 6px;
    width: 100%;
    min-height: 60px;
    padding: 12px 14px;
    border-radius: 12px;
    border: 2px solid #cbd5e1;
    background: #ffffff;
    text-align: left;
    cursor: pointer;
  }

  .choice-card:hover {
    border-color: #0f766e;
    background: #f0fdfa;
  }

  .choice-title {
    font-size: 15px;
    font-weight: 600;
    color: #0f172a;
  }

  .choice-preview {
    font-size: 13px;
    color: #0f766e;
  }

  .preview-box {
    padding: 10px 12px;
    border-radius: 12px;
    background: #f0fdf4;
    border: 1px solid #bbf7d0;
    font-size: 13px;
    color: #14532d;
  }

  .warning-list {
    margin: 0;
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
