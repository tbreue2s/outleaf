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
    exportNodesAsMarkdown,
    exportSubtreeAsMarkdown,
    inspectSubtreePaste,
    parseMarkdown,
    resolveSubtreeImport,
  } from './lib/parser';
  import {
    createGuideMindmap,
    createMapId,
    GUIDE_MAP_ID,
    loadPersistedState,
    savePersistedState,
  } from './lib/storage';
  import {
    appendChildrenToNode,
    cloneTree,
    cloneTreeWithNewIds,
    collapseSubtreeRecursive,
    collectNodesInOrder,
    deleteNodesByIds,
    expandSubtreeRecursive,
    findNodeById,
    getNodeDepth,
    moveNodesToParentAtIndex,
    moveNodesToTarget,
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
  let saveTargetMap: Mindmap | null = $state(null);
  let deleteTargetMap: Mindmap | null = $state(null);
  let activeMenuNode: TreeNode | null = $state(null);
  let importTargetNode: TreeNode | null = $state(null);

  let selectedNodeIds: string[] = $state([]);
  let isMultiSelectMode = $state(false);
  let internalClipboardText = $state('');

  const fileHandles = new Map<string, FileHandleLike>();

  type UndoEntry =
    | {
        kind: 'tree';
        label: string;
        mapId: string;
        root: TreeNode;
        selectedNodeIds: string[];
      }
    | {
        kind: 'delete-map';
        label: string;
        map: Mindmap;
        index: number;
        prevActiveMapId: string | null;
        prevSelectedNodeIds: string[];
        deletedFileHandle?: FileHandleLike;
        deletedFileContent?: string;
      };

  let undoStack: UndoEntry[] = $state([]);
  let redoStack: UndoEntry[] = $state([]);
  let toastMessage: string | null = $state(null);
  let toastTimer: ReturnType<typeof setTimeout> | null = null;

  const activeMap = $derived(maps.find((m) => m.id === activeMapId) ?? maps[0] ?? null);

  const selectedNodes = $derived.by(() => {
    if (!activeMap || selectedNodeIds.length === 0) return [];
    const set = new Set(selectedNodeIds);
    return collectNodesInOrder(activeMap.root, set);
  });

  const selectedNonRootNodes = $derived.by(() => {
    if (!activeMap) return [];
    return selectedNodes.filter((n) => n.id !== activeMap.root.id);
  });

  const canModifySelected = $derived(selectedNonRootNodes.length > 0);
  const canCopySelected = $derived(selectedNodes.length > 0);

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
        selectedNodeIds: [...selectedNodeIds],
      },
    ];
    redoStack = [];
  }

  function updateActiveRoot(updater: (root: TreeNode) => TreeNode) {
    if (!activeMap) return;
    const nextRoot = updater(activeMap.root);
    maps = maps.map((m) =>
      m.id === activeMap.id ? { ...m, root: nextRoot, updatedAt: Date.now() } : m,
    );
    persist();
  }

  function toggleMultiSelectNode(nodeId: string) {
    if (!activeMap) return;
    if (selectedNodeIds.includes(nodeId)) {
      selectedNodeIds = selectedNodeIds.filter((id) => id !== nodeId);
      return;
    }

    const newDepth = getNodeDepth(activeMap.root, nodeId);
    if (newDepth === -1) return;

    if (selectedNodeIds.length > 0) {
      const currentDepth = getNodeDepth(activeMap.root, selectedNodeIds[0]);
      if (currentDepth === newDepth) {
        selectedNodeIds = [...selectedNodeIds, nodeId];
        return;
      }
      selectedNodeIds = [nodeId];
      showToast(`Auswahl auf Ebene ${newDepth} gewechselt`);
      return;
    }

    selectedNodeIds = [nodeId];
  }

  function handleShortTapNode(nodeId: string) {
    if (!activeMap) return;
    if (isMultiSelectMode) {
      const newDepth = getNodeDepth(activeMap.root, nodeId);
      const currentDepth =
        selectedNodeIds.length > 0 ? getNodeDepth(activeMap.root, selectedNodeIds[0]) : newDepth;

      if (currentDepth === newDepth) {
        toggleMultiSelectNode(nodeId);
        return;
      }

      // Short click on a different level exits multi-select mode and selects the clicked node
      isMultiSelectMode = false;
      selectedNodeIds = [nodeId];
      return;
    }

    const wasAlreadySelected =
      selectedNodeIds.length === 1 && selectedNodeIds[0] === nodeId;

    if (!wasAlreadySelected) {
      selectedNodeIds = [nodeId];
      return;
    }

    const existing = findNodeById(activeMap.root, nodeId);
    if (!existing || existing.children.length === 0) return;
    const isCollapsing = !existing.collapsed;
    pushTreeUndo(isCollapsing ? 'Zuklappen' : 'Aufklappen');
    updateActiveRoot((root) => toggleNodeCollapsed(root, nodeId));
    if (isCollapsing) {
      void canvasRef?.centerOnNode(nodeId);
    }
  }

  function handleEnterMultiSelect(nodeId: string) {
    if (!activeMap) return;
    isMultiSelectMode = true;
    const newDepth = getNodeDepth(activeMap.root, nodeId);
    const currentDepth =
      selectedNodeIds.length > 0 ? getNodeDepth(activeMap.root, selectedNodeIds[0]) : -1;
    if (currentDepth === newDepth && !selectedNodeIds.includes(nodeId)) {
      selectedNodeIds = [...selectedNodeIds, nodeId];
    } else {
      selectedNodeIds = [nodeId];
    }
    showToast('Mehrfachauswahl aktiv · Tippen zum Wählen');
  }

  function handleTempExpandNode(nodeId: string, collapsed: boolean) {
    if (!activeMap) return;
    function setOne(node: TreeNode): TreeNode {
      if (node.id === nodeId) {
        return { ...node, collapsed };
      }
      let changed = false;
      const children = node.children.map((c) => {
        const u = setOne(c);
        if (u !== c) changed = true;
        return u;
      });
      return changed ? { ...node, children } : node;
    }
    updateActiveRoot(setOne);
  }

  function handleDropNodes(nodeIds: string[], targetId: string) {
    if (!activeMap || nodeIds.length === 0) return;
    const targetNode = findNodeById(activeMap.root, targetId);
    if (!targetNode) return;
    const label =
      nodeIds.length === 1
        ? `Knoten unter „${targetNode.text}“ verschieben`
        : `${nodeIds.length} Knoten unter „${targetNode.text}“ verschieben`;
    pushTreeUndo(label);
    updateActiveRoot((root) => moveNodesToTarget(root, new Set(nodeIds), targetId));
    isMultiSelectMode = false;
    selectedNodeIds = [];
    showToast(
      nodeIds.length === 1
        ? `Unter „${targetNode.text}“ verschoben`
        : `${nodeIds.length} Knoten unter „${targetNode.text}“ verschoben`,
    );
  }

  function handleDropNodesBetween(nodeIds: string[], parentId: string, insertIndex: number) {
    if (!activeMap || nodeIds.length === 0) return;
    const parentNode = findNodeById(activeMap.root, parentId);
    if (!parentNode) return;
    const label =
      nodeIds.length === 1
        ? `Knoten unter „${parentNode.text}“ einsortieren`
        : `${nodeIds.length} Knoten unter „${parentNode.text}“ einsortieren`;
    pushTreeUndo(label);
    updateActiveRoot((root) =>
      moveNodesToParentAtIndex(root, new Set(nodeIds), parentId, insertIndex),
    );
    isMultiSelectMode = false;
    selectedNodeIds = [];
    showToast(
      nodeIds.length === 1 ? 'Knoten dazwischen geschoben' : `${nodeIds.length} Knoten dazwischen geschoben`,
    );
  }

  function handleClearSelection() {
    selectedNodeIds = [];
    isMultiSelectMode = false;
  }

  function handleTripleTapNode(nodeId: string, expandAll: boolean) {
    if (!activeMap) return;
    const existing = findNodeById(activeMap.root, nodeId);
    selectedNodeIds = [nodeId];
    if (!existing || existing.children.length === 0) return;

    // Coalesce up to 2 preceding single-tap undo entries so one Undo reverts the whole triple-tap
    let baseEntry: UndoEntry | null = null;
    for (let i = 0; i < 2; i++) {
      const last = undoStack[undoStack.length - 1];
      if (
        last &&
        last.kind === 'tree' &&
        last.mapId === activeMap.id &&
        (last.label === 'Zuklappen' || last.label === 'Aufklappen')
      ) {
        undoStack = undoStack.slice(0, -1);
        baseEntry = last;
      } else {
        break;
      }
    }

    if (baseEntry && baseEntry.kind === 'tree') {
      undoStack = [
        ...undoStack,
        { ...baseEntry, label: expandAll ? 'Ast aufklappen' : 'Ast zuklappen' },
      ];
      redoStack = [];
    } else {
      pushTreeUndo(expandAll ? 'Ast aufklappen' : 'Ast zuklappen');
    }

    updateActiveRoot((root) =>
      expandAll ? expandSubtreeRecursive(root, nodeId) : collapseSubtreeRecursive(root, nodeId),
    );
    if (!expandAll) {
      void canvasRef?.centerOnNode(nodeId);
    }
  }

  function handleDeleteSelectedNodes() {
    if (!activeMap || selectedNonRootNodes.length === 0) return;
    const count = selectedNonRootNodes.length;
    const label =
      count === 1 ? `„${selectedNonRootNodes[0].text}“ löschen` : `${count} Knoten löschen`;
    pushTreeUndo(label);
    const ids = new Set(selectedNonRootNodes.map((n) => n.id));
    updateActiveRoot((root) => deleteNodesByIds(root, ids));
    selectedNodeIds = [];
    isMultiSelectMode = false;
    showToast(count === 1 ? `„${selectedNonRootNodes[0].text}“ gelöscht` : `${count} Knoten gelöscht`);
  }

  async function handleCopySelectedNodes() {
    if (!activeMap || selectedNodes.length === 0) return;
    const md = exportNodesAsMarkdown(selectedNodes);
    internalClipboardText = md;
    const ok = await copyTextToClipboard(md);
    isMultiSelectMode = false;
    showToast(
      ok
        ? selectedNodes.length > 1
          ? `${selectedNodes.length} Knoten kopiert`
          : 'In Zwischenablage kopiert'
        : 'Kopieren fehlgeschlagen',
    );
  }

  async function handleCutSelectedNodes() {
    if (!activeMap || selectedNonRootNodes.length === 0) return;
    const nodesToCut = selectedNonRootNodes;
    const md = exportNodesAsMarkdown(nodesToCut);
    internalClipboardText = md;
    await copyTextToClipboard(md);

    const count = nodesToCut.length;
    const label = count === 1 ? `„${nodesToCut[0].text}“ ausschneiden` : `${count} Knoten ausschneiden`;
    pushTreeUndo(label);
    const ids = new Set(nodesToCut.map((n) => n.id));
    updateActiveRoot((root) => deleteNodesByIds(root, ids));
    selectedNodeIds = [];
    isMultiSelectMode = false;
    showToast(count === 1 ? `„${nodesToCut[0].text}“ ausgeschnitten` : `${count} Knoten ausgeschnitten`);
  }

  async function handlePasteUnderSelected() {
    if (!activeMap) return;
    const targets = selectedNodes.length > 0 ? selectedNodes : [activeMap.root];

    const systemText = await readTextFromClipboard();
    const rawText =
      systemText && systemText.trim().length > 0 ? systemText : internalClipboardText;

    if (!rawText || !rawText.trim()) {
      showToast('Zwischenablage ist leer oder nicht lesbar');
      return;
    }

    try {
      const inspection = inspectSubtreePaste(rawText);
      const baseNodes =
        inspection.kind === 'heading-with-bullets'
          ? resolveSubtreeImport(inspection, 'wrap-heading')
          : resolveSubtreeImport(inspection);

      if (baseNodes.length === 0) {
        showToast('Keine gültigen Knoten in der Zwischenablage');
        return;
      }

      pushTreeUndo(
        targets.length === 1
          ? `Unter „${targets[0].text}“ einfügen`
          : `Unter ${targets.length} Knoten einfügen`,
      );
      updateActiveRoot((root) => {
        let next = root;
        targets.forEach((t, idx) => {
          const nodesForTarget = idx === 0 ? baseNodes : baseNodes.map(cloneTreeWithNewIds);
          next = appendChildrenToNode(next, t.id, nodesForTarget);
        });
        return next;
      });
      isMultiSelectMode = false;
      showToast(`${baseNodes.length} Knoten eingefügt`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Einfügen fehlgeschlagen');
    }
  }

  async function applyHistoryEntry(
    entry: UndoEntry,
    targetStack: 'redo' | 'undo',
  ): Promise<void> {
    if (entry.kind === 'tree') {
      const currentMap = maps.find((m) => m.id === entry.mapId);
      if (currentMap) {
        const inverse: UndoEntry = {
          kind: 'tree',
          label: entry.label,
          mapId: currentMap.id,
          root: cloneTree(currentMap.root),
          selectedNodeIds: [...selectedNodeIds],
        };
        if (targetStack === 'redo') {
          redoStack = [...redoStack.slice(-29), inverse];
        } else {
          undoStack = [...undoStack.slice(-29), inverse];
        }
      }

      maps = maps.map((m) =>
        m.id === entry.mapId ? { ...m, root: entry.root, updatedAt: Date.now() } : m,
      );
      activeMapId = entry.mapId;
      selectedNodeIds = entry.selectedNodeIds;
      persist();
      showToast(
        targetStack === 'redo'
          ? `Rückgängig: ${entry.label}`
          : `Wiederholt: ${entry.label}`,
      );
      return;
    }

    if (targetStack === 'redo') {
      // Undo a map deletion -> restore map, push inverse (delete-map) to redoStack
      const inverse: UndoEntry = { ...entry };
      redoStack = [...redoStack.slice(-29), inverse];

      const restored = [...maps];
      const insertAt = Math.min(entry.index, restored.length);
      restored.splice(insertAt, 0, entry.map);
      maps = restored;
      activeMapId = entry.prevActiveMapId ?? entry.map.id;
      selectedNodeIds = entry.prevSelectedNodeIds;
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
      return;
    }

    // Redo a map deletion -> remove map again, push inverse to undoStack
    undoStack = [...undoStack.slice(-29), { ...entry }];
    if (entry.deletedFileHandle && typeof entry.deletedFileHandle.remove === 'function') {
      try {
        await entry.deletedFileHandle.remove();
      } catch {
        // Ignore if file was already gone or permission revoked
      }
    }
    const remaining = maps.filter((m) => m.id !== entry.map.id);
    if (remaining.length === 0) {
      const guide = createGuideMindmap();
      maps = [guide];
      activeMapId = guide.id;
    } else {
      maps = remaining;
      if (activeMapId === entry.map.id) {
        activeMapId = remaining[0].id;
      }
    }
    selectedNodeIds = [];
    isMultiSelectMode = false;
    persist();
    requestAnimationFrame(() => void canvasRef?.fitToView());
    showToast(`Wiederholt: ${entry.label}`);
  }

  async function handleUndo() {
    const entry = undoStack[undoStack.length - 1];
    if (!entry) return;
    undoStack = undoStack.slice(0, -1);
    await applyHistoryEntry(entry, 'redo');
  }

  async function handleRedo() {
    const entry = redoStack[redoStack.length - 1];
    if (!entry) return;
    redoStack = redoStack.slice(0, -1);
    await applyHistoryEntry(entry, 'undo');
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
    selectedNodeIds = [];
    isMultiSelectMode = false;
    persist();
    showNewMapModal = false;
    showToast(`Mindmap „${newMap.title}“ angelegt`);
    requestAnimationFrame(() => void canvasRef?.fitToView());
    return newMap;
  }

  function handleSelectMap(id: string) {
    activeMapId = id;
    selectedNodeIds = [];
    isMultiSelectMode = false;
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
    if (!target || target.id === GUIDE_MAP_ID) {
      deleteTargetMap = null;
      return;
    }
    deleteTargetMap = null;

    const index = maps.findIndex((m) => m.id === target.id);
    const prevActiveMapId = activeMapId;
    const prevSelectedNodeIds = [...selectedNodeIds];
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
        prevSelectedNodeIds,
        deletedFileHandle: fileDeleted ? handle : undefined,
        deletedFileContent: fileDeleted ? deletedFileContent : undefined,
      },
    ];
    redoStack = [];

    const remaining = maps.filter((m) => m.id !== target.id);
    if (remaining.length === 0) {
      const guide = createGuideMindmap();
      maps = [guide];
      activeMapId = guide.id;
    } else {
      maps = remaining;
      if (activeMapId === target.id) {
        activeMapId = remaining[0].id;
      }
    }
    selectedNodeIds = [];
    isMultiSelectMode = false;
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

  async function handleSaveMapLocal(targetMap: Mindmap) {
    const content = exportSubtreeAsMarkdown(targetMap.root);
    const suggestedName = sanitizeFilename(targetMap.title);

    if (supportsSavePicker()) {
      try {
        const handle = await pickSaveFileHandle(suggestedName);
        if (handle) {
          await writeToFileHandle(handle, content);
          fileHandles.set(targetMap.id, handle);
          showToast(`„${targetMap.title}“ lokal gespeichert`);
          return;
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
      }
    }

    saveTargetMap = targetMap;
  }

  function handleSaveFromModal(filename: string) {
    if (!saveTargetMap) return;
    const content = exportSubtreeAsMarkdown(saveTargetMap.root);
    triggerBlobDownload(content, filename);
    saveTargetMap = null;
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

  async function handleCopyFromMenu(node: TreeNode) {
    const isMulti = selectedNodes.length > 1 && selectedNodeIds.includes(node.id);
    const md = isMulti ? exportNodesAsMarkdown(selectedNodes) : exportSubtreeAsMarkdown(node);
    internalClipboardText = md;
    const ok = await copyTextToClipboard(md);
    activeMenuNode = null;
    isMultiSelectMode = false;
    showToast(
      ok
        ? isMulti
          ? `${selectedNodes.length} Knoten kopiert`
          : 'In Zwischenablage kopiert'
        : 'Kopieren fehlgeschlagen',
    );
  }

  function handleImportSubtree(newNodes: TreeNode[]) {
    if (!activeMap || !importTargetNode) return;
    const targetId = importTargetNode.id;
    pushTreeUndo(`Unter „${importTargetNode.text}“ einfügen`);
    updateActiveRoot((root) => appendChildrenToNode(root, targetId, newNodes));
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
        disabled={!canModifySelected}
        onclick={handleDeleteSelectedNodes}
        title="Markierte Knoten & Unterknoten löschen"
        aria-label="Knoten löschen"
      >
        🗑
      </button>
      <button
        type="button"
        class="tool-btn"
        disabled={!canCopySelected}
        onclick={handleCopySelectedNodes}
        title="Markierte Knoten als Markdown kopieren"
        aria-label="Knoten kopieren"
      >
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
        </svg>
      </button>
      <button
        type="button"
        class="tool-btn"
        disabled={!canModifySelected}
        onclick={handleCutSelectedNodes}
        title="Markierte Knoten & Unterknoten ausschneiden"
        aria-label="Knoten ausschneiden"
      >
        ✂
      </button>
      <button
        type="button"
        class="tool-btn"
        onclick={handlePasteUnderSelected}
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
      <button
        type="button"
        class="tool-btn"
        disabled={redoStack.length === 0}
        onclick={handleRedo}
        title="Rückgängig gemachte Aktion wiederholen"
        aria-label="Wiederholen"
      >
        ↪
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
          {selectedNodeIds}
          {isMultiSelectMode}
          onShortTapNode={handleShortTapNode}
          onTripleTapNode={handleTripleTapNode}
          onEnterMultiSelect={handleEnterMultiSelect}
          onTempExpandNode={handleTempExpandNode}
          onDropNodes={handleDropNodes}
          onDropNodesBetween={handleDropNodesBetween}
          onClearSelection={handleClearSelection}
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
            onclick={() => activeMenuNode && handleCopyFromMenu(activeMenuNode)}
          >
            <span>
              {#if selectedNodes.length > 1 && selectedNodeIds.includes(activeMenuNode.id)}
                Auswahl ({selectedNodes.length}) als Markdown kopieren
              {:else}
                Als Markdown kopieren
              {/if}
            </span>
            <span class="sheet-sub">Relativ als Markdown-Outline</span>
          </button>
        </div>
      </div>
    </div>
  {/if}

  {#if saveTargetMap}
    <SaveFileModal
      defaultFilename={sanitizeFilename(saveTargetMap.title)}
      onClose={() => (saveTargetMap = null)}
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
      onSaveMapLocal={handleSaveMapLocal}
      onOpenNew={() => (showNewMapModal = true)}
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
    gap: 2px;
    flex-shrink: 0;
  }

  .tool-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 38px;
    min-height: 48px;
    padding: 0 4px;
    border: 1.5px solid #e2e8f0;
    border-radius: 12px;
    background: #ffffff;
    color: #0f172a;
    font-size: 16px;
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
