<script lang="ts">
  import { untrack } from 'svelte';
  import type { Mindmap } from '../lib/types';

  interface Props {
    map: Mindmap;
    linkedFilename: string | null;
    canDeleteFile: boolean;
    onClose: () => void;
    onConfirm: (deleteFromFilesystem: boolean) => void;
  }

  let { map, linkedFilename, canDeleteFile, onClose, onConfirm }: Props = $props();

  let alsoDeleteFile = $state(false);
  let filesystemConfirmed = $state(false);

  const mapTitle = untrack(() => map.title);

  function handleToggleFileDelete(checked: boolean) {
    alsoDeleteFile = checked;
    if (!checked) {
      filesystemConfirmed = false;
    }
  }

  function handleConfirmClick() {
    if (alsoDeleteFile && !filesystemConfirmed) {
      filesystemConfirmed = true;
      return;
    }
    onConfirm(alsoDeleteFile);
  }
</script>

<div class="modal-backdrop" role="presentation" onclick={onClose}>
  <div
    class="modal-card"
    role="dialog"
    aria-modal="true"
    aria-labelledby="delete-map-title"
    tabindex="-1"
    onclick={(e) => e.stopPropagation()}
    onkeydown={(e) => e.key === 'Escape' && onClose()}
  >
    <div class="modal-header">
      <h2 id="delete-map-title">Mindmap löschen</h2>
      <button type="button" class="icon-close-btn" aria-label="Schließen" onclick={onClose}>
        ✕
      </button>
    </div>

    <div class="modal-body">
      <p class="delete-lead">
        Möchtest du <strong>„{mapTitle}“</strong> aus Outleaf entfernen?
      </p>

      {#if canDeleteFile && linkedFilename}
        <label class="fs-checkbox-card">
          <input
            type="checkbox"
            checked={alsoDeleteFile}
            onchange={(e) => handleToggleFileDelete(e.currentTarget.checked)}
          />
          <div class="fs-checkbox-text">
            <span class="fs-title">Auch lokale Datei vom Dateisystem löschen</span>
            <span class="fs-sub">Verknüpfte Datei: <code>{linkedFilename}</code></span>
          </div>
        </label>

        {#if alsoDeleteFile}
          <div class="fs-warning-box">
            {#if filesystemConfirmed}
              <strong>Letzte Bestätigung:</strong> Die Datei <code>{linkedFilename}</code> wird
              jetzt sowohl aus der App als auch vom Dateisystem gelöscht.
            {:else}
              <strong>Achtung:</strong> Beim Löschen wird auch die lokale Datei
              <code>{linkedFilename}</code> von deinem Gerät entfernt.
            {/if}
          </div>
        {/if}
      {:else}
        <div class="info-box">
          Es wird nur der Eintrag in der App (<code>localStorage</code>) gelöscht.
          {#if linkedFilename}
            Die lokale Datei <code>{linkedFilename}</code> bleibt auf deinem Gerät erhalten.
          {:else}
            Lokale Dateien auf deinem Gerät werden nicht verändert.
          {/if}
        </div>
      {/if}

      <div class="modal-actions">
        <button type="button" class="btn-secondary" onclick={onClose}>Abbrechen</button>
        <button
          type="button"
          class="btn-danger"
          onclick={handleConfirmClick}
        >
          {#if alsoDeleteFile && !filesystemConfirmed}
            Weiter zur Bestätigung
          {:else if alsoDeleteFile && filesystemConfirmed}
            Endgültig (App + Datei) löschen
          {:else}
            In App löschen
          {/if}
        </button>
      </div>
    </div>
  </div>
</div>

<style>
  .delete-lead {
    margin: 0;
    font-size: 15px;
    line-height: 1.45;
    color: #0f172a;
  }

  .fs-checkbox-card {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    padding: 12px;
    border-radius: 12px;
    border: 1.5px solid #cbd5e1;
    background: #f8fafc;
    cursor: pointer;
  }

  .fs-checkbox-card input[type='checkbox'] {
    width: 22px;
    height: 22px;
    margin-top: 2px;
    flex-shrink: 0;
    accent-color: #dc2626;
  }

  .fs-checkbox-text {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .fs-title {
    font-size: 14px;
    font-weight: 600;
    color: #0f172a;
  }

  .fs-sub {
    font-size: 12px;
    color: #475569;
  }

  .fs-warning-box {
    padding: 10px 12px;
    border-radius: 12px;
    background: #fef2f2;
    border: 1px solid #fecaca;
    color: #991b1b;
    font-size: 13px;
    line-height: 1.45;
  }

  .info-box {
    padding: 10px 12px;
    border-radius: 12px;
    background: #f1f5f9;
    color: #475569;
    font-size: 13px;
    line-height: 1.45;
  }
</style>
