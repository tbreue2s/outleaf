<script lang="ts">
  import { countAllNodes } from '../lib/tree';
  import type { Mindmap } from '../lib/types';

  interface Props {
    maps: Mindmap[];
    activeMapId: string | null;
    onClose: () => void;
    onSelect: (id: string) => void;
    onRename: (id: string, newTitle: string) => void;
    onDelete: (id: string) => void;
    onOpenNew: () => void;
  }

  let { maps, activeMapId, onClose, onSelect, onRename, onDelete, onOpenNew }: Props = $props();

  let editingId: string | null = $state(null);
  let editTitle = $state('');
  let confirmDeleteId: string | null = $state(null);

  function startRename(map: Mindmap) {
    editingId = map.id;
    editTitle = map.title;
    confirmDeleteId = null;
  }

  function saveRename(id: string) {
    const trimmed = editTitle.trim();
    if (trimmed) {
      onRename(id, trimmed);
    }
    editingId = null;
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
      <button
        type="button"
        class="btn-primary"
        onclick={() => {
          onClose();
          onOpenNew();
        }}
      >
        + Neue Mindmap aus Markdown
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
            {:else if confirmDeleteId === map.id}
              <div class="confirm-delete-row">
                <span>„{map.title}“ wirklich löschen?</span>
                <div class="confirm-btns">
                  <button
                    type="button"
                    class="btn-danger btn-sm"
                    onclick={() => {
                      onDelete(map.id);
                      confirmDeleteId = null;
                    }}
                  >
                    Löschen
                  </button>
                  <button
                    type="button"
                    class="btn-secondary btn-sm"
                    onclick={() => (confirmDeleteId = null)}
                  >
                    Abbrechen
                  </button>
                </div>
              </div>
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
                <span class="map-meta">{countAllNodes(map.root)} Knoten</span>
              </button>
              <div class="map-item-actions">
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
                  onclick={() => (confirmDeleteId = map.id)}
                >
                  🗑
                </button>
              </div>
            {/if}
          </div>
        {/each}
      </div>
    </div>
  </div>
</div>

<style>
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
    min-width: 48px;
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

  .rename-row,
  .confirm-delete-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    width: 100%;
    padding: 6px;
    font-size: 14px;
  }

  .confirm-btns {
    display: flex;
    gap: 6px;
    flex-shrink: 0;
  }

  .btn-sm {
    min-height: 40px;
    padding: 6px 12px;
  }
</style>
