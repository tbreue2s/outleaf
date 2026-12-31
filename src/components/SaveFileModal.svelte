<script lang="ts">
  import { untrack } from 'svelte';

  interface Props {
    defaultFilename: string;
    onClose: () => void;
    onSave: (filename: string) => void;
  }

  let { defaultFilename, onClose, onSave }: Props = $props();

  let filename = $state(untrack(() => defaultFilename));

  function handleSubmit(e: Event) {
    e.preventDefault();
    const trimmed = filename.trim();
    if (!trimmed) return;
    const finalName = /\.(md|markdown|txt)$/i.test(trimmed) ? trimmed : `${trimmed}.md`;
    onSave(finalName);
  }
</script>

<div class="modal-backdrop" role="presentation" onclick={onClose}>
  <div
    class="modal-card"
    role="dialog"
    aria-modal="true"
    aria-labelledby="save-file-title"
    tabindex="-1"
    onclick={(e) => e.stopPropagation()}
    onkeydown={(e) => e.key === 'Escape' && onClose()}
  >
    <div class="modal-header">
      <h2 id="save-file-title">Lokal speichern</h2>
      <button type="button" class="icon-close-btn" aria-label="Schließen" onclick={onClose}>
        ✕
      </button>
    </div>

    <form onsubmit={handleSubmit} class="modal-body">
      <label class="field-label" for="save-filename">Dateiname (Markdown .md)</label>
      <input
        id="save-filename"
        type="text"
        class="text-input"
        bind:value={filename}
        placeholder="mindmap.md"
      />
      <div class="modal-actions">
        <button type="button" class="btn-secondary" onclick={onClose}>Abbrechen</button>
        <button type="submit" class="btn-primary" disabled={!filename.trim()}>
          Speichern
        </button>
      </div>
    </form>
  </div>
</div>
