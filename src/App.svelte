<script lang="ts">
  import { onMount, tick } from 'svelte';
  import DeleteMapModal from './components/DeleteMapModal.svelte';
  import DriveSyncModal from './components/DriveSyncModal.svelte';
  import MapManagerModal from './components/MapManagerModal.svelte';
  import MindmapCanvas from './components/MindmapCanvas.svelte';
  import NewMapModal from './components/NewMapModal.svelte';
  import NodeEditModal, { type NodeEditMode } from './components/NodeEditModal.svelte';
  import SaveFileModal from './components/SaveFileModal.svelte';
  import { copyTextToClipboard, readTextFromClipboard } from './lib/clipboard';
  import { saveDriveSyncMeta, type DriveFileSummary } from './lib/gdrive';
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
    collapseSubtreeRecursive,
    collectNodesInOrder,
    deleteNodesByIds,
    expandPathForSearch,
    expandSubtreeRecursive,
    findMatchingNodeIds,
    findNodeById,
    getNodeDepth,
    insertNodesAbove,
    insertNodesBelow,
    isNodeOrDescendant,
    moveNodesToParentAtIndex,
    moveNodesToTarget,
    renameNodeById,
    restoreSearchCollapsed,
    setSubtreeCollapsed,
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
  let showDriveSyncModal = $state(false);
  let driveAccessToken = $state<string | null>(null);
  let saveTargetMap: Mindmap | null = $state(null);
  let deleteTargetMap: Mindmap | null = $state(null);
  let editModalState: { mode: NodeEditMode; node: TreeNode } | null = $state(null);
  let popoverState: { node: TreeNode; left: number; top: number } | null = $state(null);

  let selectedNodeIds: string[] = $state([]);
  let isMultiSelectMode = $state(false);

  let lastCopiedMarkdown = $state('');
  let lastCopiedSnapshot: { markdown: string; nodes: TreeNode[] } | null = null;

  // Focus Mode state
  let focusedNodeId: string | null = $state(null);
  let preFocusCamera: { panX: number; panY: number; scale: number } | null = null;

  // Search state
  let searchOpen = $state(false);
  let searchQuery = $state('');
  let searchMatchIndex = $state(0);
  let searchTempCollapsedMap = new Map<string, boolean>();
  let searchManualModifiedIds = new Set<string>();
  let preSearchCamera: { panX: number; panY: number; scale: number } | null = null;
  let preSearchFocusedNodeId: string | null = null;
  let preSearchSelectedNodeIds: string[] = [];
  let preSearchMultiSelectMode = false;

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
  const hasClipboardMarkdown = $derived(lastCopiedMarkdown.trim().length > 0);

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
    await canvasRef?.centerOnNode(matchId, 'search');
  }

  async function openSearch() {
    preSearchCamera = canvasRef?.getCamera() ?? null;
    preSearchFocusedNodeId = focusedNodeId;
    preSearchSelectedNodeIds = [...selectedNodeIds];
    preSearchMultiSelectMode = isMultiSelectMode;
    searchOpen = true;
    searchMatchIndex = 0;
    searchTempCollapsedMap.clear();
    searchManualModifiedIds.clear();
    await tick();
    searchInputRef?.focus();
  }

  async function closeSearch(preserveCurrentPath = false) {
    const savedCam = preserveCurrentPath ? null : preSearchCamera;
    const savedFocus = preserveCurrentPath ? focusedNodeId : preSearchFocusedNodeId;
    const savedSelected = preserveCurrentPath ? selectedNodeIds : preSearchSelectedNodeIds;
    const savedMulti = preserveCurrentPath ? isMultiSelectMode : preSearchMultiSelectMode;

    if (!preserveCurrentPath) {
      restorePreviousSearchPath();
      focusedNodeId = savedFocus;
      selectedNodeIds = [...savedSelected];
      isMultiSelectMode = savedMulti;
    } else {
      searchTempCollapsedMap.clear();
    }
    searchManualModifiedIds.clear();
    searchOpen = false;
    searchQuery = '';
    searchMatchIndex = 0;
    preSearchCamera = null;

    if (savedCam) {
      await tick();
      canvasRef?.setCamera(savedCam);
    }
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
      preSearchCamera = null;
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

  function handleToggleMultiSelectMode() {
    popoverState = null;
    isMultiSelectMode = !isMultiSelectMode;
    if (isMultiSelectMode) {
      showToast('Mehrfachauswahl aktiv · Knoten antippen');
    }
  }

  function handleShortTapNode(nodeId: string) {
    if (!activeMap) return;
    popoverState = null;

    if (isMultiSelectMode) {
      toggleMultiSelectNode(nodeId);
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

  function handleLongPressNode(nodeId: string) {
    if (!activeMap || nodeId === activeMap.root.id) return;
    popoverState = null;
    if (!isMultiSelectMode) {
      isMultiSelectMode = true;
      selectedNodeIds = [nodeId];
      return;
    }
    if (!selectedNodeIds.includes(nodeId)) {
      toggleMultiSelectNode(nodeId);
    }
  }

  function handleOpenCreateSheet(nodeId: string, mode: 'add-child' | 'add-above' | 'add-below') {
    if (!activeMap) return;
    const node = findNodeById(activeMap.root, nodeId);
    if (!node) return;
    openNodeEditModal(mode, node);
  }

  function handleOpenNodePopover(node: TreeNode, anchor: { x: number; y: number }) {
    const vw = typeof window !== 'undefined' ? window.innerWidth : 390;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 844;
    const popW = 240;
    const popH = Math.min(540, Math.max(240, vh - 70));
    const left = Math.min(Math.max(12, anchor.x - popW + 24), Math.max(12, vw - popW - 12));
    const top = Math.min(Math.max(58, anchor.y - 24), Math.max(58, vh - popH - 12));
    popoverState = { node, left, top };
  }

  function clampPopoverEl(el: HTMLElement) {
    requestAnimationFrame(() => {
      if (!popoverState) return;
      const rect = el.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const clampedLeft = Math.min(
        Math.max(12, popoverState.left),
        Math.max(12, vw - rect.width - 12),
      );
      const clampedTop = Math.min(
        Math.max(58, popoverState.top),
        Math.max(58, vh - rect.height - 12),
      );
      if (
        Math.abs(clampedLeft - popoverState.left) > 1 ||
        Math.abs(clampedTop - popoverState.top) > 1
      ) {
        popoverState = { ...popoverState, left: clampedLeft, top: clampedTop };
      }
    });
  }

  function handleClearSelection() {
    popoverState = null;
    selectedNodeIds = [];
    if (isMultiSelectMode) {
      isMultiSelectMode = false;
    }
  }

  function handleBranchExpandOrCollapse(expand: boolean, explicitIds?: string[]) {
    if (!activeMap) return;
    const effectiveRoot = focusedNode ?? activeMap.root;
    let targetIds: string[];
    if (explicitIds && explicitIds.length > 0) {
      targetIds = explicitIds;
    } else {
      const targets =
        selectedNodes.length > 0
          ? selectedNodes.filter((n) => !focusedNode || isNodeOrDescendant(focusedNode, n.id))
          : [effectiveRoot];
      targetIds = targets.length > 0 ? targets.map((n) => n.id) : [effectiveRoot.id];
    }

    keepSearchPathIfActive();
    if (searchOpen) {
      targetIds.forEach((id) => searchManualModifiedIds.add(id));
    }

    pushTreeUndo(expand ? 'Alle aufklappen' : 'Alle zuklappen');
    updateActiveRoot((root) => {
      let next = root;
      for (const id of targetIds) {
        next = expand ? expandSubtreeRecursive(next, id) : collapseSubtreeRecursive(next, id);
      }
      return next;
    });

    if (targetIds.length === 1 && !expand) {
      void canvasRef?.centerOnNode(targetIds[0]);
    } else if (targetIds.length === 1 && targetIds[0] === effectiveRoot.id) {
      requestAnimationFrame(() => void canvasRef?.fitToView());
    }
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
    const isRootParent = parentId === activeMap.root.id;
    showToast(
      isRootParent
        ? nodeIds.length === 1
          ? 'Unter Root verschoben'
          : `${nodeIds.length} Knoten unter Root verschoben`
        : nodeIds.length === 1
          ? 'Knoten dazwischen geschoben'
          : `${nodeIds.length} Knoten dazwischen geschoben`,
    );
  }

  function deleteSpecificNodes(nodesToDelete: TreeNode[]) {
    if (!activeMap) return;
    const effectiveRootId = focusedNode?.id ?? activeMap.root.id;
    const valid = nodesToDelete.filter(
      (n) => n.id !== activeMap.root.id && n.id !== effectiveRootId,
    );
    if (valid.length === 0) return;

    const count = valid.length;
    pushTreeUndo(count === 1 ? `„${valid[0].text}“ löschen` : `${count} Knoten löschen`);
    const ids = new Set(valid.map((n) => n.id));
    updateActiveRoot((root) => deleteNodesByIds(root, ids));
    selectedNodeIds = [];
    isMultiSelectMode = false;
    showToast(count === 1 ? `„${valid[0].text}“ gelöscht` : `${count} Knoten gelöscht`, {
      showUndo: true,
    });
  }

  async function copyMarkdownNodes(nodesToCopy: TreeNode[]) {
    if (nodesToCopy.length === 0) return;
    const md = exportNodesAsMarkdown(nodesToCopy);
    lastCopiedMarkdown = md;
    lastCopiedSnapshot = {
      markdown: md.trim(),
      nodes: nodesToCopy.map(cloneTree),
    };
    const ok = await copyTextToClipboard(md);
    isMultiSelectMode = false;
    showToast(
      ok
        ? nodesToCopy.length > 1
          ? `${nodesToCopy.length} Knoten als Markdown kopiert`
          : 'Als Markdown kopiert'
        : 'Im App-Speicher kopiert (System-Zwischenablage blockiert)',
    );
  }

  async function cutMarkdownNodes(nodesToCut: TreeNode[]) {
    if (!activeMap) return;
    const effectiveRootId = focusedNode?.id ?? activeMap.root.id;
    const valid = nodesToCut.filter(
      (n) => n.id !== activeMap.root.id && n.id !== effectiveRootId,
    );
    if (valid.length === 0) return;

    const md = exportNodesAsMarkdown(valid);
    lastCopiedMarkdown = md;
    lastCopiedSnapshot = {
      markdown: md.trim(),
      nodes: valid.map(cloneTree),
    };
    const copyPromise = copyTextToClipboard(md);

    const count = valid.length;
    pushTreeUndo(count === 1 ? `„${valid[0].text}“ ausschneiden` : `${count} Knoten ausschneiden`);
    const ids = new Set(valid.map((n) => n.id));
    updateActiveRoot((root) => deleteNodesByIds(root, ids));
    selectedNodeIds = [];
    isMultiSelectMode = false;

    const ok = await copyPromise;
    showToast(
      ok
        ? count === 1
          ? `„${valid[0].text}“ als Markdown ausgeschnitten`
          : `${count} Knoten als Markdown ausgeschnitten`
        : count === 1
          ? `„${valid[0].text}“ im App-Speicher ausgeschnitten`
          : `${count} Knoten im App-Speicher ausgeschnitten`,
      { showUndo: true },
    );
  }

  async function resolveClipboardMarkdownNodes(): Promise<TreeNode[] | null> {
    const systemText = await readTextFromClipboard();
    const rawText = (
      systemText && systemText.trim().length > 0 ? systemText : lastCopiedMarkdown
    ).trim();

    if (!rawText) {
      return null;
    }

    if (lastCopiedSnapshot && rawText === lastCopiedSnapshot.markdown) {
      return lastCopiedSnapshot.nodes.map(cloneTreeWithNewIds);
    }

    const inspection = inspectSubtreePaste(rawText);
    const nodes =
      inspection.kind === 'heading-with-bullets'
        ? resolveSubtreeImport(inspection, 'wrap-heading')
        : resolveSubtreeImport(inspection);
    return nodes.length > 0 ? nodes.map((n) => setSubtreeCollapsed(n, false)) : null;
  }

  async function pasteMarkdownAtNode(
    target: TreeNode,
    mode: 'add-above' | 'add-below' | 'add-child' = 'add-child',
  ) {
    if (!activeMap) return;
    try {
      const nodes = await resolveClipboardMarkdownNodes();
      if (!nodes) {
        showToast('Zwischenablage leer – Text hier einfügen');
        openNodeEditModal(mode, target);
        return;
      }

      if (mode === 'add-child') {
        pushTreeUndo(`Unter „${target.text}“ einfügen`);
        updateActiveRoot((root) => appendChildrenToNode(root, target.id, nodes));
      } else if (mode === 'add-above') {
        pushTreeUndo(`Über „${target.text}“ einfügen`);
        updateActiveRoot((root) => insertNodesAbove(root, target.id, nodes));
      } else {
        pushTreeUndo(`Unterhalb „${target.text}“ einfügen`);
        updateActiveRoot((root) => insertNodesBelow(root, target.id, nodes));
      }

      const posLabel =
        mode === 'add-child' ? 'unter' : mode === 'add-above' ? 'über' : 'unterhalb von';
      showToast(`${nodes.length} Knoten ${posLabel} ‚${target.text}‘ eingefügt`, {
        showUndo: true,
        durationMs: 3500,
      });
      await tick();
      await canvasRef?.centerOnNode(nodes[0].id);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Markdown konnte nicht geparst werden');
      openNodeEditModal(mode, target);
    }
  }

  function openNodeEditModal(mode: NodeEditMode, node: TreeNode) {
    keepSearchPathIfActive();
    popoverState = null;
    editModalState = { mode, node };
  }

  async function handleSaveNodeEdit(text: string, activeMode: NodeEditMode) {
    if (!activeMap || !editModalState) return;
    const { node } = editModalState;
    editModalState = null;

    if (activeMode === 'rename') {
      pushTreeUndo('Knoten umbenennen');
      updateActiveRoot((root) => renameNodeById(root, node.id, text));
      if (node.id === activeMap.root.id && activeMap.id !== GUIDE_MAP_ID) {
        maps = maps.map((m) => (m.id === activeMap.id ? { ...m, title: text } : m));
        persist();
      }
      selectedNodeIds = [node.id];
      return;
    }

    let nodesToInsert: TreeNode[];
    const trimmed = text.trim();
    if (lastCopiedSnapshot && trimmed === lastCopiedSnapshot.markdown) {
      nodesToInsert = lastCopiedSnapshot.nodes.map(cloneTreeWithNewIds);
    } else {
      try {
        const inspection = inspectSubtreePaste(text);
        if (inspection.kind === 'bullets' || inspection.kind === 'heading-with-bullets') {
          const parsed =
            inspection.kind === 'heading-with-bullets'
              ? resolveSubtreeImport(inspection, 'wrap-heading')
              : resolveSubtreeImport(inspection);
          nodesToInsert = parsed.map((n) => setSubtreeCollapsed(n, false));
        } else {
          nodesToInsert = [createTreeNode(text, [], false)];
        }
      } catch {
        nodesToInsert = [createTreeNode(text, [], false)];
      }
    }

    if (activeMode === 'add-child') {
      pushTreeUndo(`Unter „${node.text}“ einfügen`);
      updateActiveRoot((root) => appendChildrenToNode(root, node.id, nodesToInsert));
    } else if (activeMode === 'add-above') {
      pushTreeUndo(`Über „${node.text}“ einfügen`);
      updateActiveRoot((root) => insertNodesAbove(root, node.id, nodesToInsert));
    } else {
      pushTreeUndo(`Unterhalb „${node.text}“ einfügen`);
      updateActiveRoot((root) => insertNodesBelow(root, node.id, nodesToInsert));
    }
    selectedNodeIds = [nodesToInsert[0].id];
    await tick();
    await canvasRef?.centerOnNode(nodesToInsert[0].id);
  }

  async function handlePasteMarkdownInModal(activeMode: 'add-above' | 'add-below' | 'add-child') {
    if (!activeMap || !editModalState) return;
    const { node } = editModalState;
    editModalState = null;
    await pasteMarkdownAtNode(node, activeMode);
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
      popoverState = null;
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
    popoverState = null;
    focusedNodeId = null;
    preFocusCamera = null;
    void closeSearch(true);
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
    popoverState = null;
    focusedNodeId = null;
    preFocusCamera = null;
    void closeSearch(true);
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
    popoverState = null;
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

  function handleApplyRemoteToActiveMap(parsed: ParseResult, title: string) {
    if (!activeMap) return;
    pushTreeUndo(`Google Drive-Version „${title}“ übernehmen`);
    const nextTitle = activeMap.id === GUIDE_MAP_ID ? activeMap.title : title || parsed.root.text;
    maps = maps.map((m) =>
      m.id === activeMap.id
        ? { ...m, title: nextTitle, root: parsed.root, updatedAt: Date.now() }
        : m,
    );
    selectedNodeIds = [parsed.root.id];
    persist();
    showToast(`„${nextTitle}“ von Google Drive übernommen`, { showUndo: true });
    requestAnimationFrame(() => void canvasRef?.fitToView());
  }

  function handleImportDriveMap(
    parsed: ParseResult,
    file: DriveFileSummary,
    contentHash: string,
  ) {
    const created = handleCreateMap(parsed);
    saveDriveSyncMeta(created.id, {
      fileId: file.id,
      fileName: file.name,
      lastSyncedHash: contentHash,
      lastSyncedAt: Date.now(),
      remoteModifiedTime: file.modifiedTime,
    });
    showToast(`„${created.title}“ von Google Drive geöffnet`);
  }

  function handleGlobalKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape' && popoverState) {
      popoverState = null;
      return;
    }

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
      showDriveSyncModal ||
      editModalState ||
      popoverState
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
        openNodeEditModal(e.shiftKey ? 'add-above' : 'add-below', current);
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
      class="tool-btn menu-btn"
      onclick={() => (showMapManager = true)}
      title="Mindmaps"
      aria-label="Menü und Mindmaps öffnen"
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <line x1="4" y1="6" x2="20" y2="6"></line>
        <line x1="4" y1="12" x2="20" y2="12"></line>
        <line x1="4" y1="18" x2="20" y2="18"></line>
      </svg>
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
        class={['tool-btn', isMultiSelectMode && 'is-active']}
        onclick={handleToggleMultiSelectMode}
        title="Mehrfachauswahl umschalten"
        aria-label="Mehrfachauswahl"
      >
        ☑
      </button>
      <button
        type="button"
        class="tool-btn"
        onclick={() => void canvasRef?.fitToView()}
        title="Zentrieren"
        aria-label="Zentrieren"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M4 8V4h4"></path>
          <path d="M20 8V4h-4"></path>
          <path d="M4 16v4h4"></path>
          <path d="M20 16v4h-4"></path>
          <circle cx="12" cy="12" r="2"></circle>
        </svg>
      </button>
      <button
        type="button"
        class="tool-btn"
        onclick={() => handleBranchExpandOrCollapse(false)}
        title="Alle zuklappen"
        aria-label="Alle zuklappen"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <line x1="5" y1="12" x2="19" y2="12"></line>
          <polyline points="8 4 12 9 16 4"></polyline>
          <polyline points="8 20 12 15 16 20"></polyline>
        </svg>
      </button>
      <button
        type="button"
        class="tool-btn"
        onclick={() => handleBranchExpandOrCollapse(true)}
        title="Alle aufklappen"
        aria-label="Alle aufklappen"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <line x1="5" y1="12" x2="19" y2="12"></line>
          <polyline points="8 8 12 4 16 8"></polyline>
          <polyline points="8 16 12 20 16 16"></polyline>
        </svg>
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
            void closeSearch();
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
      <button type="button" class="search-close-btn" onclick={() => void closeSearch()}>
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
          activeSearchMatchId={searchOpen && searchMatches.length > 0 ? searchMatches[searchMatchIndex] : null}
          {isMultiSelectMode}
          onShortTapNode={handleShortTapNode}
          onLongPressNode={handleLongPressNode}
          onOpenCreateSheet={handleOpenCreateSheet}
          onOpenNodePopover={handleOpenNodePopover}
          onTempExpandNode={handleTempExpandNode}
          onDropNodes={handleDropNodes}
          onDropNodesBetween={handleDropNodesBetween}
          onClearSelection={handleClearSelection}
        />
      {/key}
    {/if}
  </main>

  {#if isMultiSelectMode}
    <nav class="bottom-context-bar" aria-label="Mehrfachauswahl-Aktionen">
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
        onclick={() => void copyMarkdownNodes(selectedNodes)}
      >
        Kopieren
      </button>
      <button
        type="button"
        class="ctx-btn"
        disabled={!canModifySelected}
        onclick={() => void cutMarkdownNodes(selectedNonRootNodes)}
      >
        Ausschneiden
      </button>
      <button
        type="button"
        class="ctx-btn danger"
        disabled={!canModifySelected}
        onclick={() => deleteSpecificNodes(selectedNonRootNodes)}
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
    </nav>
  {/if}

  {#if popoverState && activeMap}
    {@const popNode = popoverState.node}
    {@const isPopRoot = popNode.id === activeMap.root.id || popNode.id === focusedNode?.id}
    <div
      class="popover-backdrop"
      role="presentation"
      onclick={() => (popoverState = null)}
    >
      <div
        {@attach clampPopoverEl}
        class="node-popover"
        role="menu"
        aria-label="Aktionen für {popNode.text}"
        style="left: {popoverState.left}px; top: {popoverState.top}px;"
        onclick={(e) => e.stopPropagation()}
        onkeydown={(e) => e.key === 'Escape' && (popoverState = null)}
        tabindex="-1"
      >
        <button
          type="button"
          class="pop-item"
          onclick={() => openNodeEditModal('add-child', popNode)}
        >
          <span class="pop-icon">↳</span><span>Kind</span>
        </button>
        <button
          type="button"
          class="pop-item"
          disabled={isPopRoot}
          onclick={() => openNodeEditModal('add-above', popNode)}
        >
          <span class="pop-icon">↑</span><span>Drüber</span>
        </button>
        <button
          type="button"
          class="pop-item"
          disabled={isPopRoot}
          onclick={() => openNodeEditModal('add-below', popNode)}
        >
          <span class="pop-icon">↓</span><span>Drunter</span>
        </button>
        <button
          type="button"
          class="pop-item"
          onclick={() => openNodeEditModal('rename', popNode)}
        >
          <span class="pop-icon">✎</span><span>Bearbeiten</span>
        </button>
        {#if popNode.children.length > 0}
          <button
            type="button"
            class="pop-item"
            onclick={() => {
              const target = popNode;
              popoverState = null;
              handleBranchExpandOrCollapse(target.collapsed, [target.id]);
            }}
          >
            <span class="pop-icon">⇅</span><span>Ast {popNode.collapsed ? 'auf' : 'zu'}</span>
          </button>
        {/if}
        {#if popNode.id !== focusedNode?.id}
          <button
            type="button"
            class="pop-item"
            onclick={() => {
              const targetId = popNode.id;
              popoverState = null;
              enterFocusMode(targetId);
            }}
          >
            <span class="pop-icon">◎</span><span>Fokus</span>
          </button>
        {/if}
        <button
          type="button"
          class="pop-item"
          onclick={() => {
            const target = popNode;
            popoverState = null;
            void copyMarkdownNodes([target]);
          }}
        >
          <span class="pop-icon">❐</span><span>Kopieren (Markdown)</span>
        </button>
        <button
          type="button"
          class="pop-item"
          disabled={isPopRoot}
          onclick={() => {
            const target = popNode;
            popoverState = null;
            void cutMarkdownNodes([target]);
          }}
        >
          <span class="pop-icon">✂</span><span>Ausschneiden (Markdown)</span>
        </button>
        <button
          type="button"
          class="pop-item"
          onclick={() => {
            const target = popNode;
            popoverState = null;
            void pasteMarkdownAtNode(target, 'add-child');
          }}
        >
          <span class="pop-icon">📋</span><span>Einfügen (Markdown)</span>
        </button>
        <button
          type="button"
          class="pop-item"
          onclick={() => {
            const targetId = popNode.id;
            popoverState = null;
            selectedNodeIds = [targetId];
            isMultiSelectMode = true;
          }}
        >
          <span class="pop-icon">☑</span><span>Auswählen</span>
        </button>
        <button
          type="button"
          class="pop-item danger"
          disabled={isPopRoot}
          onclick={() => {
            const target = popNode;
            popoverState = null;
            deleteSpecificNodes([target]);
          }}
        >
          <span class="pop-icon">🗑</span><span>Löschen</span>
        </button>
      </div>
    </div>
  {/if}

  {#if editModalState && activeMap}
    <NodeEditModal
      mode={editModalState.mode}
      targetText={editModalState.node.text}
      isRoot={editModalState.node.id === activeMap.root.id || editModalState.node.id === focusedNode?.id}
      hasClipboardMarkdown={hasClipboardMarkdown}
      onClose={() => (editModalState = null)}
      onSave={handleSaveNodeEdit}
      onPasteMarkdownNodes={handlePasteMarkdownInModal}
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
      onOpenDriveSync={() => (showDriveSyncModal = true)}
    />
  {/if}

  {#if showDriveSyncModal}
    <DriveSyncModal
      {activeMap}
      accessToken={driveAccessToken}
      onTokenChange={(t) => (driveAccessToken = t)}
      onClose={() => (showDriveSyncModal = false)}
      onApplyRemoteToActiveMap={handleApplyRemoteToActiveMap}
      onImportDriveMap={handleImportDriveMap}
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
      class={['toast', isMultiSelectMode && 'above-bottom-bar']}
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
    gap: 8px;
    padding: 6px 8px;
    background: #ffffff;
    border-bottom: 1px solid #e2e8f0;
  }

  .menu-btn {
    background: #f8fafc;
  }

  .toolbar-actions {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 5px;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .toolbar-actions::-webkit-scrollbar {
    display: none;
  }

  .tool-btn {
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 40px;
    min-height: 44px;
    padding: 0 6px;
    border: 1.5px solid #e2e8f0;
    border-radius: 11px;
    background: #ffffff;
    color: #0f172a;
    font-size: 16px;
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
    font-weight: 600;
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
    border: 1px solid currentColor;
    border-radius: 999px;
    background: #ffffff;
    color: inherit;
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

  .popover-backdrop {
    position: fixed;
    inset: 0;
    z-index: 48;
    background: rgba(15, 23, 42, 0.14);
  }

  .node-popover {
    position: fixed;
    width: 240px;
    max-height: calc(100dvh - 70px);
    overflow-y: auto;
    padding: 6px;
    border-radius: 16px;
    background: #ffffff;
    border: 1px solid #e2e8f0;
    box-shadow: 0 16px 36px rgba(15, 23, 42, 0.22);
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .pop-item {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    min-height: 44px;
    padding: 8px 12px;
    border: none;
    border-radius: 10px;
    background: transparent;
    color: #0f172a;
    font-size: 14px;
    font-weight: 600;
    text-align: left;
    cursor: pointer;
  }

  .pop-item:hover:not(:disabled) {
    background: #f1f5f9;
  }

  .pop-item.danger:not(:disabled) {
    color: #dc2626;
  }

  .pop-item:disabled {
    opacity: 0.35;
    cursor: not-allowed;
  }

  .pop-icon {
    width: 20px;
    text-align: center;
    font-size: 15px;
  }

  .sr-only-file-input {
    position: fixed;
    width: 1px;
    height: 1px;
    opacity: 0;
    pointer-events: none;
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
