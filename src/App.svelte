<script lang="ts">
  import { onMount } from 'svelte';
  import MapManagerModal from './components/MapManagerModal.svelte';
  import MindmapCanvas from './components/MindmapCanvas.svelte';
  import NewMapModal from './components/NewMapModal.svelte';
  import SaveFileModal from './components/SaveFileModal.svelte';
  import SubtreeImportModal from './components/SubtreeImportModal.svelte';
  import { copyTextToClipboard } from './lib/clipboard';
  import { exportSubtreeAsMarkdown, parseMarkdown } from './lib/parser';
  import {
    createMapId,
    createSampleMindmap,
    loadPersistedState,
    savePersistedState,
  } from './lib/storage';
  import {
    appendChildrenToNode,
    cloneTree,
    collapseAllNodes,
    collapseSubtreeRecursive,
    findNodeById,
    toggleNodeCollapsed,
  } from './lib/tree';
  import type { Mindmap, ParseResult, TreeNode } from './lib/types';

  const initial = loadPersistedState();

  let maps: Mindmap[] = $state(initial.maps);
  let activeMapId: string | null = $state(initial.activeMapId);

  let canvasRef: MindmapCanvas | undefined = $state();
  let fileInputRef: HTMLInputElement | undefined = $state();
  let showNewMapModal = $state(false);
  let showMapManager = $state(false);
  let showFileMenu = $state(false);
  let showSaveModal = $state(false);
  let activeMenuNode: TreeNode | null = $state(null);
  let importTargetNode: TreeNode | null = $state(null);

  let toastState: {
    message: string;
    undoSnapshot: { mapId: string; root: TreeNode } | null;
  } | null = $state(null);
  let toastTimer: ReturnType<typeof setTimeout> | null = null;

  const activeMap = $derived(maps.find((m) => m.id === activeMapId) ?? maps[0] ?? null);

  function persist() {
    savePersistedState({
      activeMapId: activeMap?.id ?? null,
      maps,
    });
  }

  function showToast(message: string, undoSnapshot: { mapId: string; root: TreeNode } | null = null) {
    if (toastTimer) {
      clearTimeout(toastTimer);
    }
    toastState = { message, undoSnapshot };
    toastTimer = setTimeout(() => {
      toastState = null;
      toastTimer = null;
    }, undoSnapshot ? 6000 : 3000);
  }

  function updateActiveRoot(updater: (root: TreeNode) => TreeNode) {
    if (!activeMap) return;
    const nextRoot = updater(activeMap.root);
    maps = maps.map((m) =>
      m.id === activeMap.id
        ? { ...m, root: nextRoot, updatedAt: Date.now() }
        : m,
    );
    persist();
  }

  function handleToggleNode(nodeId: string) {
    const existing = activeMap ? findNodeById(activeMap.root, nodeId) : null;
    const isCollapsing = Boolean(existing && !existing.collapsed && existing.children.length > 0);
    updateActiveRoot((root) => toggleNodeCollapsed(root, nodeId));
    if (isCollapsing) {
      void canvasRef?.centerOnNode(nodeId);
    }
  }

  function handleCollapseSubtree(nodeId: string) {
    updateActiveRoot((root) => collapseSubtreeRecursive(root, nodeId));
    void canvasRef?.centerOnNode(nodeId);
  }

  function sanitizeFilename(name: string): string {
    const cleaned = name
      .trim()
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
      .replace(/\s+/g, '-');
    return `${cleaned || 'outleaf-mindmap'}.md`;
  }

  function triggerBlobDownload(content: string, filename: string) {
    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  async function handleSaveLocalFile() {
    if (!activeMap) return;
    showFileMenu = false;
    const content = exportSubtreeAsMarkdown(activeMap.root);
    const suggestedName = sanitizeFilename(activeMap.title);

    const picker = (
      window as unknown as {
        showSaveFilePicker?: (opts?: {
          suggestedName?: string;
          types?: Array<{ description?: string; accept: Record<string, string[]> }>;
        }) => Promise<{
          createWritable: () => Promise<{
            write: (data: string) => Promise<void>;
            close: () => Promise<void>;
          }>;
        }>;
      }
    ).showSaveFilePicker;

    if (typeof picker === 'function') {
      try {
        const handle = await picker({
          suggestedName,
          types: [
            {
              description: 'Markdown-Datei',
              accept: { 'text/markdown': ['.md', '.markdown', '.txt'] },
            },
          ],
        });
        const writable = await handle.createWritable();
        await writable.write(content);
        await writable.close();
        showToast('Datei lokal gespeichert');
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        // Fallback to custom filename dialog
      }
    }

    showSaveModal = true;
  }

  function handleSaveFromModal(filename: string) {
    if (!activeMap) return;
    const content = exportSubtreeAsMarkdown(activeMap.root);
    triggerBlobDownload(content, filename);
    showSaveModal = false;
    showToast(`Gespeichert als ${filename}`);
  }

  function handleOpenLocalFileClick() {
    showFileMenu = false;
    fileInputRef?.click();
  }

  async function handleFileSelected(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    try {
      const text = await file.text();
      const fallbackTitle = file.name.replace(/\.(md|markdown|txt)$/i, '').trim() || 'Neue Mindmap';
      const parsed = parseMarkdown(text, fallbackTitle);
      handleCreateMap(parsed);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Datei konnte nicht geöffnet werden.';
      showToast(msg);
    }
  }

  function handleCollapseAll() {
    updateActiveRoot((root) => collapseAllNodes(root));
    void canvasRef?.fitToView();
  }

  function handleCreateMap(result: ParseResult) {
    const now = Date.now();
    const newMap: Mindmap = {
      id: createMapId(),
      title: result.root.text,
      root: result.root,
      createdAt: now,
      updatedAt: now,
    };
    maps = [newMap, ...maps];
    activeMapId = newMap.id;
    persist();
    showNewMapModal = false;
    showToast(`Mindmap „${newMap.title}“ angelegt`);
    requestAnimationFrame(() => void canvasRef?.fitToView());
  }

  function handleSelectMap(id: string) {
    activeMapId = id;
    persist();
    requestAnimationFrame(() => void canvasRef?.fitToView());
  }

  function handleRenameMap(id: string, newTitle: string) {
    maps = maps.map((m) =>
      m.id === id
        ? {
            ...m,
            title: newTitle,
            root: { ...m.root, text: newTitle },
            updatedAt: Date.now(),
          }
        : m,
    );
    persist();
  }

  function handleDeleteMap(id: string) {
    const remaining = maps.filter((m) => m.id !== id);
    if (remaining.length === 0) {
      const sample = createSampleMindmap();
      maps = [sample];
      activeMapId = sample.id;
    } else {
      maps = remaining;
      if (activeMapId === id) {
        activeMapId = remaining[0].id;
      }
    }
    persist();
    requestAnimationFrame(() => void canvasRef?.fitToView());
  }

  async function handleCopyNodeMarkdown(node: TreeNode) {
    const md = exportSubtreeAsMarkdown(node);
    const ok = await copyTextToClipboard(md);
    activeMenuNode = null;
    if (ok) {
      showToast('In Zwischenablage kopiert');
    } else {
      showToast('Kopieren fehlgeschlagen');
    }
  }

  function handleImportSubtree(newNodes: TreeNode[]) {
    if (!activeMap || !importTargetNode) return;
    const snapshotRoot = cloneTree(activeMap.root);
    const mapId = activeMap.id;
    const targetId = importTargetNode.id;

    updateActiveRoot((root) => appendChildrenToNode(root, targetId, newNodes));
    importTargetNode = null;
    showToast(`${newNodes.length} Unterknoten angehängt`, {
      mapId,
      root: snapshotRoot,
    });
  }

  function handleUndoImport() {
    if (!toastState?.undoSnapshot) return;
    const { mapId, root } = toastState.undoSnapshot;
    maps = maps.map((m) => (m.id === mapId ? { ...m, root, updatedAt: Date.now() } : m));
    persist();
    toastState = null;
    showToast('Import rückgängig gemacht');
  }

  onMount(() => {
    persist();
  });
</script>

<div class="app-shell">
  <header class="top-bar">
    <button
      type="button"
      class="map-switcher-btn"
      onclick={() => (showMapManager = true)}
      aria-label="Mindmap wechseln oder verwalten"
    >
      <span class="app-dot" aria-hidden="true"></span>
      <span class="map-switcher-title">{activeMap?.title ?? 'Outleaf'}</span>
      <span class="chevron" aria-hidden="true">▾</span>
    </button>

    <div class="toolbar-actions">
      <button
        type="button"
        class="tool-btn"
        onclick={() => canvasRef?.fitToView()}
        title="Zentrieren / Fit-to-View"
        aria-label="Zentrieren"
      >
        ⌖
      </button>
      <button
        type="button"
        class="tool-btn"
        onclick={handleCollapseAll}
        title="Alle einklappen"
        aria-label="Alle einklappen"
      >
        ⊟
      </button>
      <button
        type="button"
        class="tool-btn"
        onclick={() => (showFileMenu = true)}
        title="Datei speichern oder öffnen"
        aria-label="Datei speichern oder öffnen"
      >
        💾
      </button>
      <button
        type="button"
        class="tool-btn primary"
        onclick={() => (showNewMapModal = true)}
        title="Neue Mindmap aus Markdown"
        aria-label="Neue Mindmap"
      >
        + Neu
      </button>
    </div>
  </header>

  <input
    bind:this={fileInputRef}
    type="file"
    accept=".md,.markdown,.txt,text/markdown,text/plain"
    class="sr-only-file-input"
    onchange={handleFileSelected}
  />

  <main class="main-area">
    {#if activeMap}
      {#key activeMap.id}
        <MindmapCanvas
          bind:this={canvasRef}
          root={activeMap.root}
          onToggleNode={handleToggleNode}
          onCollapseSubtree={handleCollapseSubtree}
          onOpenNodeMenu={(node) => (activeMenuNode = node)}
        />
      {/key}
    {/if}
  </main>

  {#if activeMenuNode}
    <div
      class="modal-backdrop"
      role="presentation"
      onclick={() => (activeMenuNode = null)}
    >
      <div
        class="modal-card action-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="node-sheet-title"
        tabindex="-1"
        onclick={(e) => e.stopPropagation()}
        onkeydown={(e) => e.key === 'Escape' && (activeMenuNode = null)}
      >
        <div class="modal-header">
          <h2 id="node-sheet-title" class="sheet-title">{activeMenuNode.text}</h2>
          <button
            type="button"
            class="icon-close-btn"
            aria-label="Schließen"
            onclick={() => (activeMenuNode = null)}
          >
            ✕
          </button>
        </div>
        <div class="modal-body">
          <button
            type="button"
            class="sheet-action-btn"
            onclick={() => {
              importTargetNode = activeMenuNode;
              activeMenuNode = null;
            }}
          >
            <span>Unterknoten einfügen</span>
            <span class="sheet-sub">Markdown hinten anhängen</span>
          </button>
          <button
            type="button"
            class="sheet-action-btn"
            onclick={() => activeMenuNode && handleCopyNodeMarkdown(activeMenuNode)}
          >
            <span>Als Markdown kopieren</span>
            <span class="sheet-sub">Relativ ab diesem Knoten</span>
          </button>
        </div>
      </div>
    </div>
  {/if}

  {#if showFileMenu}
    <div
      class="modal-backdrop"
      role="presentation"
      onclick={() => (showFileMenu = false)}
    >
      <div
        class="modal-card action-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="file-sheet-title"
        tabindex="-1"
        onclick={(e) => e.stopPropagation()}
        onkeydown={(e) => e.key === 'Escape' && (showFileMenu = false)}
      >
        <div class="modal-header">
          <h2 id="file-sheet-title">Datei</h2>
          <button
            type="button"
            class="icon-close-btn"
            aria-label="Schließen"
            onclick={() => (showFileMenu = false)}
          >
            ✕
          </button>
        </div>
        <div class="modal-body">
          <button
            type="button"
            class="sheet-action-btn"
            onclick={handleSaveLocalFile}
          >
            <span>Lokal speichern (.md)</span>
            <span class="sheet-sub">Aktuelle Mindmap als Markdown-Datei sichern</span>
          </button>
          <button
            type="button"
            class="sheet-action-btn"
            onclick={handleOpenLocalFileClick}
          >
            <span>Lokale Datei öffnen</span>
            <span class="sheet-sub">Markdown-Datei (.md / .txt) laden</span>
          </button>
        </div>
      </div>
    </div>
  {/if}

  {#if showSaveModal && activeMap}
    <SaveFileModal
      defaultFilename={sanitizeFilename(activeMap.title)}
      onClose={() => (showSaveModal = false)}
      onSave={handleSaveFromModal}
    />
  {/if}

  {#if showNewMapModal}
    <NewMapModal
      onClose={() => (showNewMapModal = false)}
      onCreate={handleCreateMap}
    />
  {/if}

  {#if importTargetNode}
    <SubtreeImportModal
      targetNode={importTargetNode}
      onClose={() => (importTargetNode = null)}
      onImport={handleImportSubtree}
    />
  {/if}

  {#if showMapManager}
    <MapManagerModal
      {maps}
      {activeMapId}
      onClose={() => (showMapManager = false)}
      onSelect={handleSelectMap}
      onRename={handleRenameMap}
      onDelete={handleDeleteMap}
      onOpenNew={() => (showNewMapModal = true)}
    />
  {/if}

  {#if toastState}
    <div class="toast" role="status" aria-live="polite">
      <span>{toastState.message}</span>
      {#if toastState.undoSnapshot}
        <button type="button" class="toast-undo-btn" onclick={handleUndoImport}>
          Rückgängig
        </button>
      {/if}
    </div>
  {/if}
</div>

<style>
  .app-shell {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    padding-top: env(safe-area-inset-top);
    background: #f8fafc;
  }

  .top-bar {
    position: relative;
    z-index: 20;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 10px;
    background: #ffffff;
    border-bottom: 1px solid #e2e8f0;
  }

  .map-switcher-btn {
    flex: 1;
    min-width: 0;
    min-height: 48px;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 12px;
    border: 1.5px solid #e2e8f0;
    border-radius: 12px;
    background: #f8fafc;
    color: #0f172a;
    font-size: 15px;
    font-weight: 700;
    cursor: pointer;
    touch-action: manipulation;
  }

  .app-dot {
    width: 10px;
    height: 10px;
    border-radius: 999px;
    background: #0f766e;
    flex-shrink: 0;
  }

  .map-switcher-title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .chevron {
    margin-left: auto;
    color: #64748b;
    font-size: 13px;
  }

  .toolbar-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .tool-btn {
    min-width: 48px;
    min-height: 48px;
    padding: 0 12px;
    border: 1.5px solid #e2e8f0;
    border-radius: 12px;
    background: #ffffff;
    color: #0f172a;
    font-size: 18px;
    font-weight: 600;
    cursor: pointer;
    touch-action: manipulation;
  }

  .tool-btn.primary {
    background: #0f766e;
    border-color: #0f766e;
    color: #ffffff;
    font-size: 14px;
    padding: 0 14px;
  }

  .main-area {
    flex: 1;
    min-height: 0;
    display: flex;
  }

  .sr-only-file-input {
    position: fixed;
    width: 1px;
    height: 1px;
    opacity: 0;
    pointer-events: none;
  }

  .action-sheet {
    max-width: 440px;
  }

  .sheet-title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .sheet-action-btn {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    width: 100%;
    min-height: 56px;
    padding: 12px 14px;
    border: 1.5px solid #e2e8f0;
    border-radius: 12px;
    background: #ffffff;
    color: #0f172a;
    font-size: 16px;
    font-weight: 600;
    text-align: left;
    cursor: pointer;
    touch-action: manipulation;
  }

  .sheet-action-btn:hover {
    border-color: #0f766e;
    background: #f0fdfa;
  }

  .sheet-sub {
    font-size: 13px;
    font-weight: 400;
    color: #64748b;
  }

  .toast {
    position: fixed;
    left: 50%;
    bottom: max(54px, calc(env(safe-area-inset-bottom) + 44px));
    transform: translateX(-50%);
    z-index: 60;
    display: flex;
    align-items: center;
    gap: 12px;
    max-width: calc(100vw - 24px);
    padding: 8px 14px;
    border-radius: 14px;
    background: #0f172a;
    color: #ffffff;
    font-size: 14px;
    font-weight: 500;
    box-shadow: 0 10px 25px rgba(15, 23, 42, 0.25);
  }

  .toast-undo-btn {
    min-height: 40px;
    padding: 6px 12px;
    border: none;
    border-radius: 10px;
    background: #14b8a6;
    color: #042f2e;
    font-size: 13px;
    font-weight: 700;
    cursor: pointer;
    touch-action: manipulation;
  }
</style>
