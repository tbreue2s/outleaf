<script lang="ts">
  import { onMount, tick } from 'svelte';
  import DeleteMapModal from './components/DeleteMapModal.svelte';
  import MapManagerModal from './components/MapManagerModal.svelte';
  import MindmapCanvas from './components/MindmapCanvas.svelte';
  import NewMapModal from './components/NewMapModal.svelte';
  import NodeEditModal, { type NodeEditMode } from './components/NodeEditModal.svelte';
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
    createTreeNode,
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
    addChildToNode,
    addSiblingAfterNode,
    appendChildrenToNode,
    cloneTree,
    cloneTreeWithNewIds,
    collapseAllNodes,
    collapseSubtreeRecursive,
    collectNodesInOrder,
    deleteNodesByIds,
    expandAllNodes,
    expandPathForSearch,
    expandSubtreeRecursive,
    findMatchingNodeIds,
    findNodeById,
    getNodeDepth,
    isNodeOrDescendant,
    moveNodesToParentAtIndex,
    moveNodesToTarget,
    renameNodeById,
    restoreSearchCollapsed,
    toggleNodeCollapsed,
  } from './lib/tree';
  import type { Mindmap, ParseResult, TreeNode } from './lib/types';

  const initial = loadPersistedState();

  let maps: Mindmap[] = $state(initial.maps);
  let activeMapId: string | null = $state(initial.activeMapId);

  let canvasRef: MindmapCanvas | undefined = $state();
  let fileInputRef: HTMLInputElement | undefined = $state();
  let searchInputRef: HTMLInputElement | undefined = $state();

  let showNewMapModal = $state(false);
  let showMapManager = $state(false);
  let saveTargetMap: Mindmap | null = $state(null);
  let deleteTargetMap: Mindmap | null = $state(null);
  let activeMenuNode: TreeNode | null = $state(null);
  let importTargetNode: TreeNode | null = $state(null);
  let editModalState: { mode: NodeEditMode; node: TreeNode } | null = $state(null);

  let selectedNodeIds: string[] = $state([]);
  let isMultiSelectMode = $state(false);
  let internalClipboardText = $state('');

  // Focus Mode state
  let focusedNodeId: string | null = $state(null);
  let preFocusCamera: { panX: number; panY: number; scale: number } | null = null;

  // Search state
  let searchOpen = $state(false);
  let searchQuery = $state('');
  let searchMatchIndex = $state(0);
  let searchTempCollapsedMap = new Map<string, boolean>();
  let searchManualModifiedIds = new Set<string>();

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
  let toastState: { message: string; showUndo: boolean } | null = $state(null);
  let toastTimer: ReturnType<typeof setTimeout> | null = null;

  const activeMap = $derived(maps.find((m) => m.id === activeMapId) ?? maps[0] ?? null);

  const focusedNode = $derived.by(() => {
    if (!activeMap || !focusedNodeId) return null;
    return findNodeById(activeMap.root, focusedNodeId);
  });

  const displayRoot = $derived(focusedNode ?? activeMap?.root ?? null);

  const selectedNodes = $derived.by(() => {
    if (!activeMap || selectedNodeIds.length === 0) return [];
    const set = new Set(selectedNodeIds);
    return collectNodesInOrder(activeMap.root, set);
  });

  const selectedNonRootNodes = $derived.by(() => {
    if (!activeMap) return [];
    const effectiveRootId = focusedNode?.id ?? activeMap.root.id;
    return selectedNodes.filter((n) => n.id !== activeMap.root.id && n.id !== effectiveRootId);
  });

  const canModifySelected = $derived(selectedNonRootNodes.length > 0);
  const canCopySelected = $derived(selectedNodes.length > 0);
  const hasClipboard = $derived(internalClipboardText.trim().length > 0);

  const searchMatches = $derived.by(() => {
    if (!activeMap || !searchOpen || !searchQuery.trim()) return [];
    return findMatchingNodeIds(activeMap.root, searchQuery);
  });

  function persist() {
    savePersistedState({
      activeMapId: activeMap?.id ?? null,
      maps,
    });
  }

  function showToast(message: string, options?: { showUndo?: boolean; durationMs?: number }) {
    if (toastTimer) {
      clearTimeout(toastTimer);
    }
    const showUndo = options?.showUndo ?? false;
    const durationMs = options?.durationMs ?? (showUndo ? 3500 : 2800);
    toastState = { message, showUndo };
    toastTimer = setTimeout(() => {
      toastState = null;
      toastTimer = null;
    }, durationMs);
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

  function restorePreviousSearchPath() {
    if (!activeMap || searchTempCollapsedMap.size === 0) {
      searchTempCollapsedMap.clear();
      return;
    }
    const saved = new Map(searchTempCollapsedMap);
    const manual = new Set(searchManualModifiedIds);
    searchTempCollapsedMap.clear();
    updateActiveRoot((root) => restoreSearchCollapsed(root, saved, manual));
  }

  async function jumpToSearchMatch(index: number) {
    if (!activeMap || searchMatches.length === 0) return;
    const wrapped = ((index % searchMatches.length) + searchMatches.length) % searchMatches.length;
    searchMatchIndex = wrapped;
    const matchId = searchMatches[wrapped];

    restorePreviousSearchPath();

    // If match is outside current focus subtree, exit focus cleanly
    if (focusedNode && !isNodeOrDescendant(focusedNode, matchId)) {
      focusedNodeId = null;
      preFocusCamera = null;
    }

    const { root: nextRoot, changedCollapsedMap } = expandPathForSearch(activeMap.root, matchId);
    searchTempCollapsedMap = changedCollapsedMap;
    if (changedCollapsedMap.size > 0) {
      updateActiveRoot(() => nextRoot);
    }

    selectedNodeIds = [matchId];
    isMultiSelectMode = false;
    await tick();
    await canvasRef?.centerOnNode(matchId, 'right');
  }

  async function openSearch() {
    searchOpen = true;
    searchMatchIndex = 0;
    searchTempCollapsedMap.clear();
    searchManualModifiedIds.clear();
    await tick();
    searchInputRef?.focus();
  }

  function closeSearch(preserveCurrentPath = false) {
    if (!preserveCurrentPath) {
      restorePreviousSearchPath();
    } else {
      searchTempCollapsedMap.clear();
    }
    searchManualModifiedIds.clear();
    searchOpen = false;
    searchQuery = '';
    searchMatchIndex = 0;
  }

  function handleSearchInput(val: string) {
    searchQuery = val;
    searchMatchIndex = 0;
    if (!val.trim()) {
      restorePreviousSearchPath();
      return;
    }
    if (searchMatches.length > 0) {
      void jumpToSearchMatch(0);
    } else {
      restorePreviousSearchPath();
    }
  }

  function keepSearchPathIfActive() {
    if (searchOpen) {
      searchTempCollapsedMap.clear();
    }
  }

  function enterFocusMode(nodeId: string) {
    if (!activeMap) return;
    const target = findNodeById(activeMap.root, nodeId);
    if (!target) return;
    if (!focusedNodeId && canvasRef) {
      preFocusCamera = canvasRef.getCamera();
    }
    focusedNodeId = nodeId;
    selectedNodeIds = [nodeId];
    isMultiSelectMode = false;
    requestAnimationFrame(() => void canvasRef?.fitToView());
  }

  async function exitFocusMode() {
    if (!focusedNodeId) return;
    const savedCam = preFocusCamera;
    focusedNodeId = null;
    preFocusCamera = null;
    await tick();
    if (savedCam && canvasRef) {
      canvasRef.setCamera(savedCam);
    } else {
      void canvasRef?.fitToView();
    }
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

      isMultiSelectMode = false;
      selectedNodeIds = [nodeId];
      keepSearchPathIfActive();
      return;
    }

    const wasAlreadySelected =
      selectedNodeIds.length === 1 && selectedNodeIds[0] === nodeId;

    if (!wasAlreadySelected) {
      selectedNodeIds = [nodeId];
      keepSearchPathIfActive();
      return;
    }

    const existing = findNodeById(activeMap.root, nodeId);
    if (!existing || existing.children.length === 0) return;
    if (searchOpen) {
      searchManualModifiedIds.add(nodeId);
    }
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

  function handleClearSelection() {
    selectedNodeIds = [];
    isMultiSelectMode = false;
  }

  function handleBranchExpandOrCollapse(expand: boolean) {
    if (!activeMap || selectedNodes.length === 0) return;
    const ids = selectedNodes.map((n) => n.id);
    if (searchOpen) {
      ids.forEach((id) => searchManualModifiedIds.add(id));
    }
    pushTreeUndo(expand ? 'Ast aufklappen' : 'Ast zuklappen');
    updateActiveRoot((root) => {
      let next = root;
      for (const id of ids) {
        next = expand ? expandSubtreeRecursive(next, id) : collapseSubtreeRecursive(next, id);
      }
      return next;
    });
    if (!expand && ids.length === 1) {
      void canvasRef?.centerOnNode(ids[0]);
    }
  }

  function handleGlobalExpandAll() {
    if (!activeMap) return;
    keepSearchPathIfActive();
    pushTreeUndo('Alle aufklappen');
    updateActiveRoot((root) => expandAllNodes(root));
    requestAnimationFrame(() => void canvasRef?.fitToView());
  }

  function handleGlobalCollapseAll() {
    if (!activeMap) return;
    keepSearchPathIfActive();
    pushTreeUndo('Alle zuklappen');
    updateActiveRoot((root) => collapseAllNodes(root));
    selectedNodeIds = [focusedNode?.id ?? activeMap.root.id];
    isMultiSelectMode = false;
    requestAnimationFrame(() => void canvasRef?.fitToView());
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
    pushTreeUndo(
      nodeIds.length === 1
        ? `Knoten unter „${targetNode.text}“ verschieben`
        : `${nodeIds.length} Knoten unter „${targetNode.text}“ verschieben`,
    );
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
    pushTreeUndo(
      nodeIds.length === 1
        ? `Knoten unter „${parentNode.text}“ einsortieren`
        : `${nodeIds.length} Knoten unter „${parentNode.text}“ einsortieren`,
    );
    updateActiveRoot((root) =>
      moveNodesToParentAtIndex(root, new Set(nodeIds), parentId, insertIndex),
    );
    isMultiSelectMode = false;
    selectedNodeIds = [];
    showToast(
      nodeIds.length === 1
        ? 'Knoten dazwischen geschoben'
        : `${nodeIds.length} Knoten dazwischen geschoben`,
    );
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
    showToast(
      count === 1 ? `„${selectedNonRootNodes[0].text}“ gelöscht` : `${count} Knoten gelöscht`,
      { showUndo: true },
    );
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
    const label =
      count === 1 ? `„${nodesToCut[0].text}“ ausschneiden` : `${count} Knoten ausschneiden`;
    pushTreeUndo(label);
    const ids = new Set(nodesToCut.map((n) => n.id));
    updateActiveRoot((root) => deleteNodesByIds(root, ids));
    selectedNodeIds = [];
    isMultiSelectMode = false;
    showToast(
      count === 1 ? `„${nodesToCut[0].text}“ ausgeschnitten` : `${count} Knoten ausgeschnitten`,
      { showUndo: true },
    );
  }

  async function handlePasteUnderSelected() {
    if (!activeMap) return;
    const targets = selectedNodes.length > 0 ? selectedNodes : [displayRoot ?? activeMap.root];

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
      const msg =
        targets.length === 1
          ? `${baseNodes.length} Knoten unter ‚${targets[0].text}‘ eingefügt`
          : `${baseNodes.length} Knoten unter ${targets.length} Knoten eingefügt`;
      showToast(msg, { showUndo: true, durationMs: 3500 });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Einfügen fehlgeschlagen');
    }
  }

  function openNodeEditModal(mode: NodeEditMode, node: TreeNode) {
    keepSearchPathIfActive();
    editModalState = { mode, node };
  }

  async function handleSaveNodeEdit(text: string) {
    if (!activeMap || !editModalState) return;
    const { mode, node } = editModalState;
    editModalState = null;

    if (mode === 'rename') {
      pushTreeUndo('Knoten umbenennen');
      updateActiveRoot((root) => renameNodeById(root, node.id, text));
      if (node.id === activeMap.root.id && activeMap.id !== GUIDE_MAP_ID) {
        maps = maps.map((m) => (m.id === activeMap.id ? { ...m, title: text } : m));
        persist();
      }
      selectedNodeIds = [node.id];
      return;
    }

    const newNode = createTreeNode(text, [], true);
    if (mode === 'add-child') {
      pushTreeUndo(`Kind unter „${node.text}“ anlegen`);
      updateActiveRoot((root) => addChildToNode(root, node.id, newNode));
    } else {
      pushTreeUndo(`Geschwister nach „${node.text}“ anlegen`);
      updateActiveRoot((root) => addSiblingAfterNode(root, node.id, newNode));
    }
    selectedNodeIds = [newNode.id];
    await tick();
    await canvasRef?.centerOnNode(newNode.id);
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
      isMultiSelectMode = false;
      if (focusedNodeId && !findNodeById(entry.root, focusedNodeId)) {
        focusedNodeId = null;
        preFocusCamera = null;
      }
      persist();
      showToast(
        targetStack === 'redo'
          ? `Rückgängig: ${entry.label}`
          : `Wiederholt: ${entry.label}`,
      );
      return;
    }

    if (targetStack === 'redo') {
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

    undoStack = [...undoStack.slice(-29), { ...entry }];
    if (entry.deletedFileHandle && typeof entry.deletedFileHandle.remove === 'function') {
      try {
        await entry.deletedFileHandle.remove();
      } catch {
        // Ignore if file was already gone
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
    focusedNodeId = null;
    preFocusCamera = null;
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
    focusedNodeId = null;
    preFocusCamera = null;
    closeSearch(true);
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
    focusedNodeId = null;
    preFocusCamera = null;
    closeSearch(true);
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
    focusedNodeId = null;
    preFocusCamera = null;
    persist();
    requestAnimationFrame(() => void canvasRef?.fitToView());
    showToast(
      fileDeleted
        ? `„${target.title}“ & Datei gelöscht`
        : `„${target.title}“ aus App gelöscht`,
      { showUndo: true },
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
    const targetName = importTargetNode.text;
    pushTreeUndo(`Unter „${targetName}“ einfügen`);
    updateActiveRoot((root) => appendChildrenToNode(root, targetId, newNodes));
    importTargetNode = null;
    showToast(`${newNodes.length} Knoten unter ‚${targetName}‘ eingefügt`, {
      showUndo: true,
      durationMs: 3500,
    });
  }

  function handleGlobalKeydown(e: KeyboardEvent) {
    const activeEl = document.activeElement as HTMLElement | null;
    const isInputFocused = Boolean(
      activeEl &&
        (activeEl.tagName === 'INPUT' ||
          activeEl.tagName === 'TEXTAREA' ||
          activeEl.isContentEditable),
    );
    if (isInputFocused) return;
    if (
      showNewMapModal ||
      showMapManager ||
      saveTargetMap ||
      deleteTargetMap ||
      activeMenuNode ||
      importTargetNode ||
      editModalState
    ) {
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      void openSearch();
      return;
    }

    if (selectedNodes.length !== 1) return;
    const current = selectedNodes[0];

    if (e.key === 'Tab') {
      e.preventDefault();
      openNodeEditModal('add-child', current);
    } else if (e.key === 'Enter') {
      if (activeMap && current.id !== activeMap.root.id && current.id !== focusedNode?.id) {
        e.preventDefault();
        openNodeEditModal('add-sibling', current);
      }
    } else if (e.key === 'F2') {
      e.preventDefault();
      openNodeEditModal('rename', current);
    }
  }

  onMount(() => {
    persist();
  });
</script>

<svelte:window onkeydown={handleGlobalKeydown} />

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
        class={['tool-btn', searchOpen && 'is-active']}
        onclick={() => (searchOpen ? closeSearch() : openSearch())}
        title="Suchen"
        aria-label="Suchen"
      >
        🔍
      </button>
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
        onclick={handleGlobalExpandAll}
        title="Alle aufklappen"
        aria-label="Alle aufklappen"
      >
        ⊞
      </button>
      <button
        type="button"
        class="tool-btn"
        onclick={handleGlobalCollapseAll}
        title="Alle zuklappen"
        aria-label="Alle zuklappen"
      >
        ⊟
      </button>
      <button
        type="button"
        class="tool-btn"
        disabled={undoStack.length === 0}
        onclick={handleUndo}
        title="Rückgängig"
        aria-label="Rückgängig"
      >
        ↩
      </button>
      <button
        type="button"
        class="tool-btn"
        disabled={redoStack.length === 0}
        onclick={handleRedo}
        title="Wiederholen"
        aria-label="Wiederholen"
      >
        ↪
      </button>
    </div>
  </header>

  {#if searchOpen}
    <div class="search-bar" role="search">
      <input
        bind:this={searchInputRef}
        type="search"
        class="search-input"
        placeholder="Knoten suchen…"
        value={searchQuery}
        oninput={(e) => handleSearchInput(e.currentTarget.value)}
        onkeydown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            if (searchMatches.length > 0) {
              void jumpToSearchMatch(searchMatchIndex + (e.shiftKey ? -1 : 1));
            }
          } else if (e.key === 'Escape') {
            closeSearch();
          }
        }}
      />
      <span class="search-count">
        {searchMatches.length > 0 ? `${searchMatchIndex + 1} / ${searchMatches.length}` : '0 / 0'}
      </span>
      <button
        type="button"
        class="search-nav-btn"
        disabled={searchMatches.length === 0}
        onclick={() => jumpToSearchMatch(searchMatchIndex - 1)}
      >
        Zurück
      </button>
      <button
        type="button"
        class="search-nav-btn"
        disabled={searchMatches.length === 0}
        onclick={() => jumpToSearchMatch(searchMatchIndex + 1)}
      >
        Weiter
      </button>
      <button type="button" class="search-close-btn" onclick={() => closeSearch()}>
        Schließen
      </button>
    </div>
  {/if}

  {#if focusedNode}
    <div class="focus-banner">
      <span class="focus-label">Fokus: <strong>{focusedNode.text}</strong></span>
      <button type="button" class="focus-exit-btn" onclick={exitFocusMode}>
        Beenden
      </button>
    </div>
  {/if}

  <input
    bind:this={fileInputRef}
    type="file"
    accept=".md,.markdown,.txt,text/markdown,text/plain"
    class="sr-only-file-input"
    onchange={handleFileSelected}
  />

  <main class="main-area">
    {#if activeMap && displayRoot}
      {#key activeMap.id}
        <MindmapCanvas
          bind:this={canvasRef}
          root={displayRoot}
          {selectedNodeIds}
          {isMultiSelectMode}
          onShortTapNode={handleShortTapNode}
          onEnterMultiSelect={handleEnterMultiSelect}
          onTempExpandNode={handleTempExpandNode}
          onDropNodes={handleDropNodes}
          onDropNodesBetween={handleDropNodesBetween}
          onClearSelection={handleClearSelection}
          onOpenNodeMenu={(node) => {
            selectedNodeIds = [node.id];
            activeMenuNode = node;
          }}
        />
      {/key}
    {/if}
  </main>

  {#if selectedNodes.length > 0 || isMultiSelectMode}
    <nav class="bottom-context-bar" aria-label="Knoten-Aktionen">
      {#if isMultiSelectMode}
        <span class="multi-chip">{selectedNodes.length} gewählt</span>
        <button
          type="button"
          class="ctx-btn"
          disabled={selectedNodes.length === 0}
          onclick={() => handleBranchExpandOrCollapse(true)}
        >
          Ast auf
        </button>
        <button
          type="button"
          class="ctx-btn"
          disabled={selectedNodes.length === 0}
          onclick={() => handleBranchExpandOrCollapse(false)}
        >
          Ast zu
        </button>
        <button
          type="button"
          class="ctx-btn"
          disabled={!canCopySelected}
          onclick={handleCopySelectedNodes}
        >
          Kopieren
        </button>
        <button
          type="button"
          class="ctx-btn"
          disabled={!canModifySelected}
          onclick={handleCutSelectedNodes}
        >
          Ausschneiden
        </button>
        <button
          type="button"
          class="ctx-btn danger"
          disabled={!canModifySelected}
          onclick={handleDeleteSelectedNodes}
        >
          Löschen
        </button>
        <button
          type="button"
          class="ctx-btn primary"
          onclick={() => (isMultiSelectMode = false)}
        >
          Fertig
        </button>
      {:else if selectedNodes.length === 1}
        {@const sel = selectedNodes[0]}
        <button
          type="button"
          class="ctx-btn primary"
          onclick={() => openNodeEditModal('add-child', sel)}
        >
          + Kind
        </button>
        <button
          type="button"
          class="ctx-btn"
          onclick={() => openNodeEditModal('rename', sel)}
        >
          ✎ Bearbeiten
        </button>
        {#if sel.children.length > 0}
          <button
            type="button"
            class="ctx-btn"
            onclick={() => handleBranchExpandOrCollapse(true)}
          >
            Ast auf
          </button>
          <button
            type="button"
            class="ctx-btn"
            onclick={() => handleBranchExpandOrCollapse(false)}
          >
            Ast zu
          </button>
        {/if}
        {#if sel.id !== focusedNode?.id}
          <button
            type="button"
            class="ctx-btn"
            onclick={() => enterFocusMode(sel.id)}
          >
            Fokus
          </button>
        {/if}
        <button
          type="button"
          class="ctx-btn"
          onclick={handleCopySelectedNodes}
        >
          Kopieren
        </button>
        <button
          type="button"
          class="ctx-btn"
          disabled={!canModifySelected}
          onclick={handleCutSelectedNodes}
        >
          Ausschneiden
        </button>
        {#if hasClipboard}
          <button
            type="button"
            class="ctx-btn"
            onclick={handlePasteUnderSelected}
          >
            Einfügen
          </button>
        {/if}
        <button
          type="button"
          class="ctx-btn danger"
          disabled={!canModifySelected}
          onclick={handleDeleteSelectedNodes}
        >
          Löschen
        </button>
      {/if}
    </nav>
  {/if}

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
              const target = activeMenuNode;
              activeMenuNode = null;
              if (target) openNodeEditModal('add-child', target);
            }}
          >
            <span>+ Kind anlegen</span>
            <span class="sheet-sub">Neuen Unterknoten direkt erstellen</span>
          </button>
          <button
            type="button"
            class="sheet-action-btn"
            onclick={() => {
              const target = activeMenuNode;
              activeMenuNode = null;
              if (target) openNodeEditModal('rename', target);
            }}
          >
            <span>Bearbeiten</span>
            <span class="sheet-sub">Knotentext ändern</span>
          </button>
          <button
            type="button"
            class="sheet-action-btn"
            onclick={() => {
              const target = activeMenuNode;
              activeMenuNode = null;
              if (target) enterFocusMode(target.id);
            }}
          >
            <span>Fokus</span>
            <span class="sheet-sub">Nur diesen Unterbaum anzeigen</span>
          </button>
          <button
            type="button"
            class="sheet-action-btn"
            onclick={() => {
              importTargetNode = activeMenuNode;
              activeMenuNode = null;
            }}
          >
            <span>Unterknoten einfügen (Markdown)</span>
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

  {#if editModalState}
    <NodeEditModal
      mode={editModalState.mode}
      targetText={editModalState.node.text}
      onClose={() => (editModalState = null)}
      onSave={handleSaveNodeEdit}
    />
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

  {#if toastState}
    <div
      class={['toast', (selectedNodes.length > 0 || isMultiSelectMode) && 'above-bottom-bar']}
      role="status"
      aria-live="polite"
    >
      <span>{toastState.message}</span>
      {#if toastState.showUndo && undoStack.length > 0}
        <button type="button" class="toast-undo-btn" onclick={handleUndo}>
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
    gap: 3px;
    flex-shrink: 0;
  }

  .tool-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 40px;
    min-height: 48px;
    padding: 0 6px;
    border: 1.5px solid #e2e8f0;
    border-radius: 12px;
    background: #ffffff;
    color: #0f172a;
    font-size: 17px;
    font-weight: 600;
    cursor: pointer;
    touch-action: manipulation;
  }

  .tool-btn.is-active {
    background: #f0fdfa;
    border-color: #0f766e;
    color: #0f766e;
  }

  .tool-btn:disabled {
    opacity: 0.35;
    cursor: not-allowed;
  }

  .search-bar {
    z-index: 19;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 8px;
    background: #f8fafc;
    border-bottom: 1px solid #e2e8f0;
    overflow-x: auto;
  }

  .search-input {
    flex: 1;
    min-width: 110px;
    min-height: 44px;
    padding: 6px 10px;
    border: 1.5px solid #cbd5e1;
    border-radius: 10px;
    font-size: 14px;
    background: #ffffff;
    color: #0f172a;
  }

  .search-input:focus {
    outline: none;
    border-color: #0f766e;
  }

  .search-count {
    flex-shrink: 0;
    font-size: 13px;
    font-weight: 600;
    color: #475569;
    padding: 0 4px;
  }

  .search-nav-btn,
  .search-close-btn {
    flex-shrink: 0;
    min-height: 44px;
    padding: 0 10px;
    border: 1.5px solid #cbd5e1;
    border-radius: 10px;
    background: #ffffff;
    color: #0f172a;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
  }

  .search-nav-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  .focus-banner {
    z-index: 18;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 6px 12px;
    background: #f0fdfa;
    border-bottom: 1px solid #99f6e4;
    color: #0f766e;
    font-size: 13px;
  }

  .focus-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .focus-exit-btn {
    flex-shrink: 0;
    min-height: 36px;
    padding: 4px 12px;
    border: 1px solid #0f766e;
    border-radius: 999px;
    background: #ffffff;
    color: #0f766e;
    font-size: 12px;
    font-weight: 700;
    cursor: pointer;
  }

  .main-area {
    flex: 1;
    min-height: 0;
    display: flex;
  }

  .bottom-context-bar {
    z-index: 25;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 8px 10px;
    padding-bottom: max(8px, env(safe-area-inset-bottom));
    background: #ffffff;
    border-top: 1px solid #e2e8f0;
    box-shadow: 0 -4px 14px rgba(15, 23, 42, 0.06);
    overflow-x: auto;
    scrollbar-width: none;
  }

  .bottom-context-bar::-webkit-scrollbar {
    display: none;
  }

  .multi-chip {
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    min-height: 36px;
    padding: 0 10px;
    border-radius: 999px;
    background: #0f766e;
    color: #ffffff;
    font-size: 13px;
    font-weight: 700;
  }

  .ctx-btn {
    flex-shrink: 0;
    min-height: 46px;
    padding: 0 12px;
    border: 1.5px solid #e2e8f0;
    border-radius: 12px;
    background: #f8fafc;
    color: #0f172a;
    font-size: 13px;
    font-weight: 600;
    white-space: nowrap;
    cursor: pointer;
    touch-action: manipulation;
  }

  .ctx-btn.primary {
    background: #0f766e;
    border-color: #0f766e;
    color: #ffffff;
  }

  .ctx-btn.danger:not(:disabled) {
    color: #dc2626;
    border-color: #fecaca;
    background: #fef2f2;
  }

  .ctx-btn:disabled {
    opacity: 0.35;
    cursor: not-allowed;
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
    gap: 10px;
    max-width: calc(100vw - 24px);
    padding: 8px 14px;
    border-radius: 14px;
    background: #0f172a;
    color: #ffffff;
    font-size: 14px;
    font-weight: 500;
    box-shadow: 0 10px 25px rgba(15, 23, 42, 0.25);
  }

  .toast.above-bottom-bar {
    bottom: max(76px, calc(env(safe-area-inset-bottom) + 72px));
  }

  .toast-undo-btn {
    min-height: 36px;
    padding: 4px 10px;
    border: none;
    border-radius: 8px;
    background: #14b8a6;
    color: #042f2e;
    font-size: 13px;
    font-weight: 700;
    cursor: pointer;
  }
</style>
