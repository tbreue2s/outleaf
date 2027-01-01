<script lang="ts">
  import { onMount } from 'svelte';
  import DeleteMapModal from './components/DeleteMapModal.svelte';
  import MapManagerModal from './components/MapManagerModal.svelte';
  import MindmapCanvas from './components/MindmapCanvas.svelte';
  import NewMapModal from './components/NewMapModal.svelte';
  import SaveFileModal from './components/SaveFileModal.svelte';
  import SubtreeImportModal from './components/SubtreeImportModal.svelte';
  import { copyTextToClipboard, readTextFromClipboard } from './lib/clipboard';
  import {
    canRemoveFileHandle,
    pickOpenFileHandle,
    pickSaveFileHandle,
    supportsOpenPicker,
    supportsSavePicker,
    writeToFileHandle,
    type FileHandleLike,
  } from './lib/fileAccess';
  import {
    exportSubtreeAsMarkdown,
    inspectSubtreePaste,
    parseMarkdown,
    resolveSubtreeImport,
  } from './lib/parser';
  import {
    createMapId,
    createSampleMindmap,
    loadPersistedState,
    savePersistedState,
  } from './lib/storage';
  import {
    appendChildrenToNode,
    cloneTree,
    deleteNodeById,
    findNodeById,
    toggleNodeCollapsed,
    toggleSubtreeRecursive,
  } from './lib/tree';
  import type { Mindmap, ParseResult, TreeNode } from './lib/types';

  const initial = loadPersistedState();

  let maps: Mindmap[] = $state(initial.maps);
  let activeMapId: string | null = $state(initial.activeMapId);

  let canvasRef: MindmapCanvas | undefined = $state();
  let fileInputRef: HTMLInputElement | undefined = $state();
  let showNewMapModal = $state(false);
  let showMapManager = $state(false);
  let showSaveModal = $state(false);
  let deleteTargetMap: Mindmap | null = $state(null);
  let activeMenuNode: TreeNode | null = $state(null);
  let importTargetNode: TreeNode | null = $state(null);

  let selectedNodeId: string | null = $state(
    initial.maps.find((m) => m.id === initial.activeMapId)?.root.id ??
      initial.maps[0]?.root.id ??
      null,
  );
  let internalClipboardText = $state('');

  const fileHandles = new Map<string, FileHandleLike>();

  type UndoEntry =
    | {
        kind: 'tree';
        label: string;
        mapId: string;
        root: TreeNode;
        selectedNodeId: string | null;
      }
    | {
        kind: 'delete-map';
        label: string;
        map: Mindmap;
        index: number;
        prevActiveMapId: string | null;
        prevSelectedNodeId: string | null;
        deletedFileHandle?: FileHandleLike;
        deletedFileContent?: string;
      };

  let undoStack: UndoEntry[] = $state([]);
  let toastMessage: string | null = $state(null);
  let toastTimer: ReturnType<typeof setTimeout> | null = null;

  const activeMap = $derived(maps.find((m) => m.id === activeMapId) ?? maps[0] ?? null);

  const selectedNode = $derived.by(() => {
    if (!activeMap) return null;
    if (selectedNodeId) {
      const found = findNodeById(activeMap.root, selectedNodeId);
      if (found) return found;
    }
    return activeMap.root;
  });

  const canModifySelectedBranch = $derived(
    Boolean(activeMap && selectedNode && selectedNode.id !== activeMap.root.id),
  );

  function persist() {
    savePersistedState({
      activeMapId: activeMap?.id ?? null,
      maps,
    });
  }

  function showToast(message: string) {
    if (toastTimer) {
      clearTimeout(toastTimer);
    }
    toastMessage = message;
    toastTimer = setTimeout(() => {
      toastMessage = null;
      toastTimer = null;
    }, 3000);
  }

  function pushTreeUndo(label: string) {
    if (!activeMap) return;
    undoStack = [
      ...undoStack.slice(-29),
      {
        kind: 'tree',
        label,
        mapId: activeMap.id,
        root: cloneTree(activeMap.root),
        selectedNodeId: selectedNode?.id ?? activeMap.root.id,
      },
    ];
  }

  function updateActiveRoot(updater: (root: TreeNode) => TreeNode) {
    if (!activeMap) return;
    const nextRoot = updater(activeMap.root);
    maps = maps.map((m) =>
      m.id === activeMap.id ? { ...m, root: nextRoot, updatedAt: Date.now() } : m,
    );
    persist();
  }

  function handleToggleNode(nodeId: string) {
    if (!activeMap) return;
    const existing = findNodeById(activeMap.root, nodeId);
    if (!existing || existing.children.length === 0) return;
    const isCollapsing = !existing.collapsed;
    pushTreeUndo(isCollapsing ? 'Zuklappen' : 'Aufklappen');
    updateActiveRoot((root) => toggleNodeCollapsed(root, nodeId));
    if (isCollapsing) {
      void canvasRef?.centerOnNode(nodeId);
    }
  }

  function handleLongPressNode(nodeId: string) {
    if (!activeMap) return;
    const existing = findNodeById(activeMap.root, nodeId);
    if (!existing || existing.children.length === 0) return;
    const isCollapsing = !existing.collapsed;
    pushTreeUndo(isCollapsing ? 'Ast zuklappen' : 'Ast aufklappen');
    updateActiveRoot((root) => toggleSubtreeRecursive(root, nodeId));
    if (isCollapsing) {
      void canvasRef?.centerOnNode(nodeId);
    }
  }

  function handleDeleteSelectedNode() {
    if (!activeMap || !selectedNode || selectedNode.id === activeMap.root.id) return;
    const target = selectedNode;
    pushTreeUndo(`„${target.text}“ löschen`);
    const { root: nextRoot, parentId } = deleteNodeById(activeMap.root, target.id);
    updateActiveRoot(() => nextRoot);
    selectedNodeId = parentId ?? activeMap.root.id;
    showToast(`„${target.text}“ gelöscht`);
  }

  async function handleCutSelectedNode() {
    if (!activeMap || !selectedNode || selectedNode.id === activeMap.root.id) return;
    const target = selectedNode;
    const md = exportSubtreeAsMarkdown(target);
    internalClipboardText = md;
    await copyTextToClipboard(md);

    pushTreeUndo(`„${target.text}“ ausschneiden`);
    const { root: nextRoot, parentId } = deleteNodeById(activeMap.root, target.id);
    updateActiveRoot(() => nextRoot);
    selectedNodeId = parentId ?? activeMap.root.id;
    showToast(`„${target.text}“ ausgeschnitten`);
  }

  async function handlePasteUnderSelectedNode() {
    if (!activeMap) return;
    const target = selectedNode ?? activeMap.root;

    const systemText = await readTextFromClipboard();
    const rawText =
      systemText && systemText.trim().length > 0 ? systemText : internalClipboardText;

    if (!rawText || !rawText.trim()) {
      showToast('Zwischenablage ist leer oder nicht lesbar');
      return;
    }

    try {
      const inspection = inspectSubtreePaste(rawText);
      const newNodes =
        inspection.kind === 'heading-with-bullets'
          ? resolveSubtreeImport(inspection, 'wrap-heading')
          : resolveSubtreeImport(inspection);

      if (newNodes.length === 0) {
        showToast('Keine gültigen Knoten in der Zwischenablage');
        return;
      }

      pushTreeUndo(`Unter „${target.text}“ einfügen`);
      updateActiveRoot((root) => appendChildrenToNode(root, target.id, newNodes));
      selectedNodeId = target.id;
      showToast(`${newNodes.length} Knoten eingefügt`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Einfügen fehlgeschlagen');
    }
  }

  async function handleUndo() {
    const entry = undoStack[undoStack.length - 1];
    if (!entry) return;
    undoStack = undoStack.slice(0, -1);

    if (entry.kind === 'tree') {
      maps = maps.map((m) =>
        m.id === entry.mapId ? { ...m, root: entry.root, updatedAt: Date.now() } : m,
      );
      activeMapId = entry.mapId;
      selectedNodeId = entry.selectedNodeId;
      persist();
      showToast(`Rückgängig: ${entry.label}`);
      return;
    }

    const restored = [...maps];
    const insertAt = Math.min(entry.index, restored.length);
    restored.splice(insertAt, 0, entry.map);
    maps = restored;
    activeMapId = entry.prevActiveMapId ?? entry.map.id;
    selectedNodeId = entry.prevSelectedNodeId ?? entry.map.root.id;
    persist();
    requestAnimationFrame(() => void canvasRef?.fitToView());

    if (entry.deletedFileHandle && entry.deletedFileContent !== undefined) {
      try {
        await writeToFileHandle(entry.deletedFileHandle, entry.deletedFileContent);
        fileHandles.set(entry.map.id, entry.deletedFileHandle);
        showToast('Mindmap & Datei wiederhergestellt');
        return;
      } catch {
        showToast('Mindmap wiederhergestellt (Datei bitte erneut speichern)');
        return;
      }
    }

    showToast('Mindmap wiederhergestellt');
  }

  function handleCreateMap(result: ParseResult, linkedHandle?: FileHandleLike): Mindmap {
    const now = Date.now();
    const newMap: Mindmap = {
      id: createMapId(),
      title: result.root.text,
      root: result.root,
      createdAt: now,
      updatedAt: now,
    };
    if (linkedHandle) {
      fileHandles.set(newMap.id, linkedHandle);
    }
    maps = [newMap, ...maps];
    activeMapId = newMap.id;
    selectedNodeId = newMap.root.id;
    persist();
    showNewMapModal = false;
    showToast(`Mindmap „${newMap.title}“ angelegt`);
    requestAnimationFrame(() => void canvasRef?.fitToView());
    return newMap;
  }

  function handleSelectMap(id: string) {
    activeMapId = id;
    const found = maps.find((m) => m.id === id);
    selectedNodeId = found?.root.id ?? null;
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

  async function handleConfirmDeleteMap(deleteFromFilesystem: boolean) {
    const target = deleteTargetMap;
    if (!target) return;
    deleteTargetMap = null;

    const index = maps.findIndex((m) => m.id === target.id);
    const prevActiveMapId = activeMapId;
    const prevSelectedNodeId = selectedNodeId;
    const handle = fileHandles.get(target.id);
    let deletedFileContent: string | undefined;
    let fileDeleted = false;

    if (deleteFromFilesystem && handle && typeof handle.remove === 'function') {
      try {
        deletedFileContent = exportSubtreeAsMarkdown(target.root);
        await handle.remove();
        fileDeleted = true;
      } catch {
        showToast('Datei konnte nicht vom Dateisystem gelöscht werden');
      }
    }

    undoStack = [
      ...undoStack.slice(-29),
      {
        kind: 'delete-map',
        label: `Mindmap „${target.title}“ löschen`,
        map: target,
        index: Math.max(0, index),
        prevActiveMapId,
        prevSelectedNodeId,
        deletedFileHandle: fileDeleted ? handle : undefined,
        deletedFileContent: fileDeleted ? deletedFileContent : undefined,
      },
    ];

    const remaining = maps.filter((m) => m.id !== target.id);
    if (remaining.length === 0) {
      const sample = createSampleMindmap();
      maps = [sample];
      activeMapId = sample.id;
      selectedNodeId = sample.root.id;
    } else {
      maps = remaining;
      if (activeMapId === target.id) {
        activeMapId = remaining[0].id;
        selectedNodeId = remaining[0].root.id;
      }
    }
    persist();
    requestAnimationFrame(() => void canvasRef?.fitToView());
    showToast(
      fileDeleted
        ? `„${target.title}“ & Datei gelöscht`
        : `„${target.title}“ aus App gelöscht`,
    );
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
    const content = exportSubtreeAsMarkdown(activeMap.root);
    const suggestedName = sanitizeFilename(activeMap.title);

    if (supportsSavePicker()) {
      try {
        const handle = await pickSaveFileHandle(suggestedName);
        if (handle) {
          await writeToFileHandle(handle, content);
          fileHandles.set(activeMap.id, handle);
          showToast('Datei lokal gespeichert');
          return;
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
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

  async function handleOpenLocalFileClick() {
    if (supportsOpenPicker()) {
      try {
        const handle = await pickOpenFileHandle();
        if (handle && handle.getFile) {
          const file = await handle.getFile();
          const text = await file.text();
          const fallbackTitle =
            file.name.replace(/\.(md|markdown|txt)$/i, '').trim() || 'Neue Mindmap';
          const parsed = parseMarkdown(text, fallbackTitle);
          handleCreateMap(parsed, handle);
          return;
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
      }
    }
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

  async function handleCopyNodeMarkdown(node: TreeNode) {
    const md = exportSubtreeAsMarkdown(node);
    internalClipboardText = md;
    const ok = await copyTextToClipboard(md);
    activeMenuNode = null;
    showToast(ok ? 'In Zwischenablage kopiert' : 'Kopieren fehlgeschlagen');
  }

  function handleImportSubtree(newNodes: TreeNode[]) {
    if (!activeMap || !importTargetNode) return;
    const targetId = importTargetNode.id;
    pushTreeUndo(`Unter „${importTargetNode.text}“ einfügen`);
    updateActiveRoot((root) => appendChildrenToNode(root, targetId, newNodes));
    selectedNodeId = targetId;
    importTargetNode = null;
    showToast(`${newNodes.length} Unterknoten angehängt`);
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
      aria-label="Mindmaps, Speichern und Öffnen"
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
        class="tool-btn danger"
        disabled={!canModifySelectedBranch}
        onclick={handleDeleteSelectedNode}
        title="Markierten Knoten & Unterknoten löschen"
        aria-label="Knoten löschen"
      >
        🗑
      </button>
      <button
        type="button"
        class="tool-btn"
        disabled={!canModifySelectedBranch}
        onclick={handleCutSelectedNode}
        title="Markierten Knoten & Unterknoten ausschneiden"
        aria-label="Knoten ausschneiden"
      >
        ✂
      </button>
      <button
        type="button"
        class="tool-btn"
        onclick={handlePasteUnderSelectedNode}
        title="Aus Zwischenablage unter markiertem Knoten einfügen"
        aria-label="Einfügen"
      >
        📋
      </button>
      <button
        type="button"
        class="tool-btn"
        disabled={undoStack.length === 0}
        onclick={handleUndo}
        title="Letzte Aktion rückgängig machen"
        aria-label="Rückgängig"
      >
        ↩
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
          selectedNodeId={selectedNode?.id ?? null}
          onSelectNode={(id) => (selectedNodeId = id)}
          onToggleNode={handleToggleNode}
          onLongPressNode={handleLongPressNode}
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
      onRequestDelete={(map) => (deleteTargetMap = map)}
      onOpenNew={() => (showNewMapModal = true)}
      onSaveLocal={handleSaveLocalFile}
      onOpenLocal={handleOpenLocalFileClick}
    />
  {/if}

  {#if deleteTargetMap}
    <DeleteMapModal
      map={deleteTargetMap}
      linkedFilename={fileHandles.get(deleteTargetMap.id)?.name ?? null}
      canDeleteFile={canRemoveFileHandle(fileHandles.get(deleteTargetMap.id))}
      onClose={() => (deleteTargetMap = null)}
      onConfirm={handleConfirmDeleteMap}
    />
  {/if}

  {#if toastMessage}
    <div class="toast" role="status" aria-live="polite">
      <span>{toastMessage}</span>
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
    gap: 6px;
    padding: 6px 8px;
    background: #ffffff;
    border-bottom: 1px solid #e2e8f0;
  }

  .map-switcher-btn {
    flex: 1;
    min-width: 72px;
    min-height: 48px;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 10px;
    border: 1.5px solid #e2e8f0;
    border-radius: 12px;
    background: #f8fafc;
    color: #0f172a;
    font-size: 14px;
    font-weight: 700;
    cursor: pointer;
    touch-action: manipulation;
  }

  .app-dot {
    width: 9px;
    height: 9px;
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
    font-size: 12px;
  }

  .toolbar-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }

  .tool-btn {
    min-width: 44px;
    min-height: 48px;
    padding: 0 8px;
    border: 1.5px solid #e2e8f0;
    border-radius: 12px;
    background: #ffffff;
    color: #0f172a;
    font-size: 18px;
    font-weight: 600;
    cursor: pointer;
    touch-action: manipulation;
  }

  .tool-btn.danger:not(:disabled) {
    color: #dc2626;
  }

  .tool-btn:disabled {
    opacity: 0.35;
    cursor: not-allowed;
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
    padding: 10px 16px;
    border-radius: 14px;
    background: #0f172a;
    color: #ffffff;
    font-size: 14px;
    font-weight: 500;
    box-shadow: 0 10px 25px rgba(15, 23, 42, 0.25);
  }
</style>
