<script lang="ts">
  import { GUIDE_MAP_ID } from '../lib/storage';
  import { countAllNodes } from '../lib/tree';
  import type { Mindmap } from '../lib/types';

  interface Props {
    maps: Mindmap[];
    activeMapId: string | null;
    onClose: () => void;
    onSelect: (id: string) => void;
    onRename: (id: string, newTitle: string) => void;
    onRequestDelete: (map: Mindmap) => void;
    onSaveMapLocal: (map: Mindmap) => void;
    onOpenNew: () => void;
    onOpenLocal: () => void;
    onOpenDriveSync: () => void;
  }

  let {
    maps,
    activeMapId,
    onClose,
    onSelect,
    onRename,
    onRequestDelete,
    onSaveMapLocal,
    onOpenNew,
    onOpenLocal,
    onOpenDriveSync,
  }: Props = $props();

  let editingId: string | null = $state(null);
  let editTitle = $state('');

  function startRename(map: Mindmap) {
    editingId = map.id;
    editTitle = map.title;
  }

  function saveRename(id: string) {
    const trimmed = editTitle.trim();
    if (trimmed) {
      onRename(id, trimmed);
    }
    editingId = null;
  }

  function formatUpdatedAt(timestamp: number): string {
    const date = new Date(timestamp);
    if (Number.isNaN(date.getTime())) return '';
    const time = date.toLocaleTimeString('de-DE', {
      hour: '2-digit',
      minute: '2-digit',
    });
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const yesterdayStart = todayStart - 24 * 60 * 60 * 1000;
    if (timestamp >= todayStart) {
      return `heute, ${time}`;
    }
    if (timestamp >= yesterdayStart) {
      return `gestern, ${time}`;
    }
    const dayMonth = date.toLocaleDateString('de-DE', {
      day: '2-digit',
      month: '2-digit',
      ...(date.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}),
    });
    return `${dayMonth}, ${time}`;
  }
</script>

<div class="modal-backdrop" role="presentation" onclick={onClose}>
  <div
    class="modal-card"
    role="dialog"
    aria-modal="true"
    aria-labelledby="map-manager-title"
    tabindex="-1"
    onclick={(e) => e.stopPropagation()}
    onkeydown={(e) => e.key === 'Escape' && onClose()}
  >
    <div class="modal-header">
      <h2 id="map-manager-title">Mindmaps ({maps.length})</h2>
      <button type="button" class="icon-close-btn" aria-label="Schließen" onclick={onClose}>
        ✕
      </button>
    </div>

    <div class="modal-body">
      <div class="file-action-row">
        <button
          type="button"
          class="btn-primary file-btn"
          onclick={() => {
            onClose();
            onOpenNew();
          }}
        >
          + Neue Mindmap
        </button>
        <button
          type="button"
          class="btn-secondary file-btn"
          onclick={() => {
            onClose();
            onOpenLocal();
          }}
        >
          📂 Datei öffnen
        </button>
      </div>

      <button
        type="button"
        class="btn-secondary drive-sync-btn"
        onclick={() => {
          onClose();
          onOpenDriveSync();
        }}
      >
        ☁️ Google Drive Sync
      </button>

      <div class="map-list">
        {#each maps as map (map.id)}
          <div class={['map-item', map.id === activeMapId && 'is-active']}>
            {#if editingId === map.id}
              <form
                class="rename-row"
                onsubmit={(e) => {
                  e.preventDefault();
                  saveRename(map.id);
                }}
              >
                <input type="text" class="text-input" bind:value={editTitle} />
                <button type="submit" class="btn-primary btn-sm">OK</button>
                <button
                  type="button"
                  class="btn-secondary btn-sm"
                  onclick={() => (editingId = null)}
                >
                  ✕
                </button>
              </form>
            {:else}
              <button
                type="button"
                class="map-select-btn"
                onclick={() => {
                  onSelect(map.id);
                  onClose();
                }}
              >
                <span class="map-title">{map.title}</span>
                <span class="map-meta">
                  {countAllNodes(map.root)} Knoten · {formatUpdatedAt(map.updatedAt)}
                </span>
              </button>
              <div class="map-item-actions">
                <button
                  type="button"
                  class="icon-action-btn"
                  aria-label="Lokal speichern"
                  title="Lokal speichern (.md)"
                  onclick={() => {
                    onClose();
                    onSaveMapLocal(map);
                  }}
                >
                  💾
                </button>
                {#if map.id !== GUIDE_MAP_ID}
                  <button
                    type="button"
                    class="icon-action-btn"
                    aria-label="Umbenennen"
                    title="Umbenennen"
                    onclick={() => startRename(map)}
                  >
                    ✎
                  </button>
                  <button
                    type="button"
                    class="icon-action-btn danger"
                    aria-label="Löschen"
                    title="Löschen"
                    onclick={() => {
                      onClose();
                      onRequestDelete(map);
                    }}
                  >
                    🗑
                  </button>
                {/if}
              </div>
            {/if}
          </div>
        {/each}
      </div>
    </div>
  </div>
</div>

<style>
  .file-action-row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }

  .file-btn {
    padding: 8px 10px;
    font-size: 14px;
  }

  .drive-sync-btn {
    width: 100%;
    min-height: 44px;
    font-size: 14px;
    font-weight: 700;
  }

  .map-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
    max-height: 55vh;
    overflow-y: auto;
  }

  .map-item {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 6px;
    border-radius: 12px;
    border: 1.5px solid #e2e8f0;
    background: #ffffff;
  }

  .map-item.is-active {
    border-color: #0f766e;
    background: #f0fdfa;
  }

  .map-select-btn {
    flex: 1;
    min-width: 0;
    min-height: 48px;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    justify-content: center;
    gap: 2px;
    padding: 6px 8px;
    border: none;
    background: transparent;
    text-align: left;
    cursor: pointer;
  }

  .map-title {
    font-size: 15px;
    font-weight: 600;
    color: #0f172a;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 100%;
  }

  .map-meta {
    font-size: 12px;
    color: #64748b;
  }

  .map-item-actions {
    display: flex;
    gap: 2px;
  }

  .icon-action-btn {
    min-width: 44px;
    min-height: 48px;
    border: none;
    border-radius: 10px;
    background: transparent;
    color: #475569;
    font-size: 17px;
    cursor: pointer;
  }

  .icon-action-btn:hover {
    background: #f1f5f9;
  }

  .icon-action-btn.danger:hover {
    background: #fef2f2;
    color: #dc2626;
  }

  .rename-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    width: 100%;
    padding: 6px;
    font-size: 14px;
  }

  .btn-sm {
    min-height: 40px;
    padding: 6px 12px;
  }
</style>
