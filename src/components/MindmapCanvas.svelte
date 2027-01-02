<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import { computeFitCamera, computeTreeLayout, type NodeSize } from '../lib/layout';
  import {
    computePlusMenuLayout,
    hitTestPlusMenuSlot,
    type PlusMenuLayout,
    type PlusMenuSlotId,
  } from '../lib/radialMenu';
  import { canMoveNodesToTarget, findNodeById } from '../lib/tree';
  import type { TreeNode } from '../lib/types';

  interface Props {
    root: TreeNode;
    selectedNodeIds: string[];
    activeSearchMatchId?: string | null;
    isMultiSelectMode: boolean;
    onShortTapNode: (nodeId: string) => void;
    onLongPressNode: (nodeId: string) => void;
    onOpenCreateSheet: (nodeId: string, mode: 'add-child' | 'add-above' | 'add-below') => void;
    onOpenNodePopover: (node: TreeNode, anchor: { x: number; y: number }) => void;
    onTempExpandNode: (nodeId: string, collapsed: boolean) => void;
    onDropNodes: (nodeIds: string[], targetId: string) => void;
    onDropNodesBetween: (nodeIds: string[], parentId: string, insertIndex: number) => void;
    onClearSelection: () => void;
  }

  let {
    root,
    selectedNodeIds,
    activeSearchMatchId = null,
    isMultiSelectMode,
    onShortTapNode,
    onLongPressNode,
    onOpenCreateSheet,
    onOpenNodePopover,
    onTempExpandNode,
    onDropNodes,
    onDropNodesBetween,
    onClearSelection,
  }: Props = $props();

  const MIN_SCALE = 0.25;
  const MAX_SCALE = 2.5;
  const NODE_LONG_PRESS_MS = 380;
  const PLUS_LONG_PRESS_MS = 300;
  const MOVE_THRESHOLD_PX = 8;
  const DOUBLE_TAP_WINDOW_MS = 360;
  const HOVER_EXPAND_MS = 550;
  const EDGE_SCROLL_MARGIN = 48;
  const EDGE_SCROLL_MAX_SPEED = 9;

  let containerEl: HTMLDivElement | undefined = $state();
  let panX = $state(32);
  let panY = $state(180);
  let scale = $state(1);

  let sizeVersion = $state(0);
  const sizeMap = new Map<string, NodeSize>();

  const layout = $derived.by(() => {
    void sizeVersion;
    return computeTreeLayout(root, sizeMap);
  });

  const selectedSet = $derived(new Set(selectedNodeIds));

  // + Button 2-slot vertical swipe menu state
  interface PlusMenuState {
    pointerId: number;
    nodeId: string;
    layout: PlusMenuLayout;
    activeSlotId: PlusMenuSlotId | null;
    isStickyOpen: boolean;
  }

  let plusMenu = $state<PlusMenuState | null>(null);
  let plusPressState: {
    pointerId: number;
    nodeId: string;
    timer: ReturnType<typeof setTimeout> | null;
    triggered: boolean;
  } | null = null;

  interface BetweenTarget {
    parentId: string;
    insertIndex: number;
    lineX: number;
    lineY: number;
    lineWidth: number;
  }

  interface DragState {
    pointerId: number;
    targetNodeId: string;
    nodeIds: string[];
    label: string;
    hasDragged: boolean;
    clientX: number;
    clientY: number;
    dropTargetId: string | null;
    betweenTarget: BetweenTarget | null;
  }

  let dragState = $state<DragState | null>(null);
  const draggedSet = $derived(new Set(dragState?.hasDragged ? dragState.nodeIds : []));

  let hoverExpandTimer: ReturnType<typeof setTimeout> | null = null;
  let hoveredCollapsedId: string | null = null;
  const tempExpandedIds = new Set<string>();

  let edgeScrollFrame: number | null = null;
  let edgeScrollVx = 0;
  let edgeScrollVy = 0;

  const activePointers = new Map<number, { x: number; y: number }>();
  let lastPinchDist = 0;
  let lastPinchMid: { x: number; y: number } | null = null;

  let emptyTapTracker: { lastTime: number; x: number; y: number } | null = null;
  let oneFingerZoomState: {
    pointerId: number;
    anchorX: number;
    anchorY: number;
    lastY: number;
    hasMoved: boolean;
  } | null = null;

  let pressState: {
    pointerId: number;
    nodeId: string | null;
    startX: number;
    startY: number;
    moved: boolean;
    longPressTriggered: boolean;
    timer: ReturnType<typeof setTimeout> | null;
  } | null = null;

  let panAnimFrame: number | null = null;

  function clearLongPressTimer() {
    if (pressState?.timer) {
      clearTimeout(pressState.timer);
      pressState.timer = null;
    }
  }

  function clearPlusTimer() {
    if (plusPressState?.timer) {
      clearTimeout(plusPressState.timer);
      plusPressState.timer = null;
    }
  }

  function clearHoverExpandTimer() {
    if (hoverExpandTimer) {
      clearTimeout(hoverExpandTimer);
      hoverExpandTimer = null;
    }
    hoveredCollapsedId = null;
  }

  function stopEdgeScroll() {
    if (edgeScrollFrame !== null) {
      cancelAnimationFrame(edgeScrollFrame);
      edgeScrollFrame = null;
    }
    edgeScrollVx = 0;
    edgeScrollVy = 0;
  }

  function startEdgeScrollLoop() {
    if (edgeScrollFrame !== null) return;
    function step() {
      if (!dragState?.hasDragged || (edgeScrollVx === 0 && edgeScrollVy === 0)) {
        edgeScrollFrame = null;
        return;
      }
      panX += edgeScrollVx;
      panY += edgeScrollVy;
      updateDropTargetFromCoords(dragState.clientX, dragState.clientY);
      edgeScrollFrame = requestAnimationFrame(step);
    }
    edgeScrollFrame = requestAnimationFrame(step);
  }

  function updateEdgeScrollVelocity(clientX: number, clientY: number) {
    if (!containerEl || !dragState?.hasDragged) {
      stopEdgeScroll();
      return;
    }
    const rect = containerEl.getBoundingClientRect();
    let vx = 0;
    let vy = 0;

    const distLeft = clientX - rect.left;
    const distRight = rect.right - clientX;
    const distTop = clientY - rect.top;
    const distBottom = rect.bottom - clientY;

    if (distLeft < EDGE_SCROLL_MARGIN) {
      vx = ((EDGE_SCROLL_MARGIN - Math.max(0, distLeft)) / EDGE_SCROLL_MARGIN) * EDGE_SCROLL_MAX_SPEED;
    } else if (distRight < EDGE_SCROLL_MARGIN) {
      vx = -((EDGE_SCROLL_MARGIN - Math.max(0, distRight)) / EDGE_SCROLL_MARGIN) * EDGE_SCROLL_MAX_SPEED;
    }

    if (distTop < EDGE_SCROLL_MARGIN) {
      vy = ((EDGE_SCROLL_MARGIN - Math.max(0, distTop)) / EDGE_SCROLL_MARGIN) * EDGE_SCROLL_MAX_SPEED;
    } else if (distBottom < EDGE_SCROLL_MARGIN) {
      vy = -((EDGE_SCROLL_MARGIN - Math.max(0, distBottom)) / EDGE_SCROLL_MARGIN) * EDGE_SCROLL_MAX_SPEED;
    }

    edgeScrollVx = vx;
    edgeScrollVy = vy;
    if (vx !== 0 || vy !== 0) {
      startEdgeScrollLoop();
    } else if (edgeScrollFrame !== null) {
      cancelAnimationFrame(edgeScrollFrame);
      edgeScrollFrame = null;
    }
  }

  function restoreTempExpanded(keepTargetAndAncestorsId: string | null) {
    if (tempExpandedIds.size === 0) return;

    const keepIds = new Set<string>();
    if (keepTargetAndAncestorsId) {
      keepIds.add(keepTargetAndAncestorsId);
      function collectAncestors(node: TreeNode, targetId: string, path: string[]): boolean {
        if (node.id === targetId) {
          for (const id of path) keepIds.add(id);
          return true;
        }
        for (const c of node.children) {
          if (collectAncestors(c, targetId, [...path, node.id])) {
            return true;
          }
        }
        return false;
      }
      collectAncestors(root, keepTargetAndAncestorsId, []);
    }

    for (const id of tempExpandedIds) {
      if (!keepIds.has(id)) {
        onTempExpandNode(id, true);
      }
    }
    tempExpandedIds.clear();
  }

  function findBetweenTarget(
    clientX: number,
    clientY: number,
    dragIds: ReadonlySet<string>,
  ): BetweenTarget | null {
    if (!containerEl) return null;
    const rect = containerEl.getBoundingClientRect();
    const worldX = (clientX - rect.left - panX) / scale;
    const worldY = (clientY - rect.top - panY) / scale;

    const byParent = new Map<string, typeof layout.nodes>();
    for (const n of layout.nodes) {
      if (!n.parentId) continue;
      const arr = byParent.get(n.parentId) ?? [];
      arr.push(n);
      byParent.set(n.parentId, arr);
    }

    for (const [parentId, siblings] of byParent) {
      if (!canMoveNodesToTarget(root, dragIds, parentId)) continue;
      siblings.sort((a, b) => a.y - b.y);
      const minX = Math.min(...siblings.map((s) => s.x));
      const maxRight = Math.max(...siblings.map((s) => s.x + s.width));
      if (worldX < minX - 28 || worldX > maxRight + 32) continue;

      const first = siblings[0];
      if (worldY >= first.y - 20 && worldY <= first.y + 6) {
        return {
          parentId,
          insertIndex: first.childIndex,
          lineX: first.x - 8,
          lineY: first.y - 7,
          lineWidth: Math.max(first.width, 160) + 12,
        };
      }

      for (let i = 1; i < siblings.length; i++) {
        const prev = siblings[i - 1];
        const curr = siblings[i];
        const gapTop = prev.y + prev.height - 6;
        const gapBottom = curr.y + 6;
        if (worldY >= gapTop && worldY <= gapBottom) {
          return {
            parentId,
            insertIndex: curr.childIndex,
            lineX: Math.min(prev.x, curr.x) - 8,
            lineY: (prev.y + prev.height + curr.y) / 2,
            lineWidth: Math.max(prev.width, curr.width, 160) + 12,
          };
        }
      }

      const last = siblings[siblings.length - 1];
      if (worldY >= last.y + last.height - 6 && worldY <= last.y + last.height + 20) {
        return {
          parentId,
          insertIndex: last.childIndex + 1,
          lineX: last.x - 8,
          lineY: last.y + last.height + 7,
          lineWidth: Math.max(last.width, 160) + 12,
        };
      }
    }

    return null;
  }

  function updateDropTargetFromCoords(clientX: number, clientY: number) {
    if (!dragState) return;
    const dragIds = new Set(dragState.nodeIds);

    const between = findBetweenTarget(clientX, clientY, dragIds);
    if (between) {
      dragState.betweenTarget = between;
      dragState.dropTargetId = null;
      clearHoverExpandTimer();
      return;
    }

    dragState.betweenTarget = null;

    const els = document.elementsFromPoint(clientX, clientY);
    let foundId: string | null = null;

    for (const el of els) {
      const nodeEl = (el as HTMLElement).closest?.('[data-node-id]') as HTMLElement | null;
      const candidateId = nodeEl?.dataset.nodeId;
      if (candidateId) {
        if (canMoveNodesToTarget(root, dragIds, candidateId)) {
          foundId = candidateId;
        }
        break;
      }
    }

    dragState.dropTargetId = foundId;

    if (foundId) {
      const hoveredNode = findNodeById(root, foundId);
      if (hoveredNode && hoveredNode.collapsed && hoveredNode.children.length > 0) {
        if (hoveredCollapsedId !== foundId) {
          clearHoverExpandTimer();
          hoveredCollapsedId = foundId;
          const targetId = foundId;
          hoverExpandTimer = setTimeout(() => {
            if (dragState?.hasDragged && dragState.dropTargetId === targetId) {
              tempExpandedIds.add(targetId);
              onTempExpandNode(targetId, false);
            }
            hoverExpandTimer = null;
          }, HOVER_EXPAND_MS);
        }
      } else {
        clearHoverExpandTimer();
      }
    } else {
      clearHoverExpandTimer();
    }
  }

  let plusHandledAt = 0;

  function handlePlusPointerDown(e: PointerEvent, nodeId: string) {
    e.stopPropagation();
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    clearPlusTimer();
    const timer = setTimeout(() => {
      if (plusPressState && plusPressState.pointerId === e.pointerId) {
        plusPressState.triggered = true;
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          navigator.vibrate(15);
        }
        if (nodeId === root.id) {
          plusPressState = null;
          plusHandledAt = performance.now();
          onOpenCreateSheet(nodeId, 'add-child');
          return;
        }
        const vw = typeof window !== 'undefined' ? window.innerWidth : 390;
        const vh = typeof window !== 'undefined' ? window.innerHeight : 844;
        plusMenu = {
          pointerId: e.pointerId,
          nodeId,
          layout: computePlusMenuLayout({
            anchorX: e.clientX,
            anchorY: e.clientY,
            viewportWidth: vw,
            viewportHeight: vh,
          }),
          activeSlotId: null,
          isStickyOpen: false,
        };
      }
    }, PLUS_LONG_PRESS_MS);

    plusPressState = {
      pointerId: e.pointerId,
      nodeId,
      timer,
      triggered: false,
    };
  }

  function handleWindowPointerMove(e: PointerEvent) {
    if (plusPressState && plusPressState.pointerId === e.pointerId) {
      if (plusMenu && !plusMenu.isStickyOpen) {
        const hit = hitTestPlusMenuSlot(plusMenu.layout, e.clientX, e.clientY);
        const nextId = hit?.id ?? null;
        if (nextId !== plusMenu.activeSlotId) {
          plusMenu.activeSlotId = nextId;
          if (nextId && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            navigator.vibrate(8);
          }
        }
      }
    }
  }

  function handleWindowPointerUp(e: PointerEvent) {
    if (!plusPressState || plusPressState.pointerId !== e.pointerId) return;
    clearPlusTimer();

    if (plusMenu && !plusMenu.isStickyOpen && plusMenu.pointerId === e.pointerId) {
      const slotId = plusMenu.activeSlotId;
      const nodeId = plusMenu.nodeId;
      plusPressState = null;
      plusHandledAt = performance.now();
      if (slotId) {
        plusMenu = null;
        onOpenCreateSheet(nodeId, slotId === 'above' ? 'add-above' : 'add-below');
      } else {
        plusMenu.isStickyOpen = true;
      }
      return;
    }

    if (!plusPressState.triggered) {
      const nodeId = plusPressState.nodeId;
      plusPressState = null;
      plusHandledAt = performance.now();
      onOpenCreateSheet(nodeId, 'add-child');
      return;
    }

    plusPressState = null;
  }

  function handlePlusPointerMove(_e: PointerEvent) {
    // Handled on window so slight thumb drift off the 22px button still tracks smoothly
  }

  function handlePlusPointerUp(_e: PointerEvent) {
    // Handled on window so releasing after slight thumb drift always triggers reliably
  }

  function handlePlusClick(e: MouseEvent, nodeId: string) {
    e.stopPropagation();
    if (performance.now() - plusHandledAt < 400) {
      return;
    }
    if (plusMenu) return;
    clearPlusTimer();
    plusPressState = null;
    onOpenCreateSheet(nodeId, 'add-child');
  }

  function cancelPanAnimation() {
    if (panAnimFrame !== null) {
      cancelAnimationFrame(panAnimFrame);
      panAnimFrame = null;
    }
  }

  function animatePanTo(targetX: number, targetY: number, durationMs = 180) {
    cancelPanAnimation();
    const startX = panX;
    const startY = panY;
    const startTime = performance.now();

    function step(now: number) {
      const t = Math.min(1, (now - startTime) / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      panX = startX + (targetX - startX) * eased;
      panY = startY + (targetY - startY) * eased;
      if (t < 1) {
        panAnimFrame = requestAnimationFrame(step);
      } else {
        panAnimFrame = null;
      }
    }

    panAnimFrame = requestAnimationFrame(step);
  }

  function clampScale(s: number): number {
    return Math.min(MAX_SCALE, Math.max(MIN_SCALE, s));
  }

  function getPointerPairMetrics() {
    const pts = Array.from(activePointers.values());
    const dx = pts[1].x - pts[0].x;
    const dy = pts[1].y - pts[0].y;
    return {
      dist: Math.hypot(dx, dy),
      mid: {
        x: (pts[0].x + pts[1].x) / 2,
        y: (pts[0].y + pts[1].y) / 2,
      },
    };
  }

  function handleCanvasPointerDown(e: PointerEvent) {
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    const target = e.target as HTMLElement | null;
    if (plusMenu?.isStickyOpen) {
      if (target?.closest('[data-plus-menu]')) return;
      plusMenu = null;
      return;
    }
    if (target?.closest('[data-node-action-btn]')) {
      return;
    }

    cancelPanAnimation();
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 2) {
      clearLongPressTimer();
      clearHoverExpandTimer();
      stopEdgeScroll();
      emptyTapTracker = null;
      oneFingerZoomState = null;
      if (dragState) {
        restoreTempExpanded(null);
        dragState = null;
      }
      if (pressState) {
        pressState.moved = true;
      }
      const metrics = getPointerPairMetrics();
      lastPinchDist = metrics.dist;
      lastPinchMid = metrics.mid;
      return;
    }

    if (activePointers.size === 1) {
      const nodeEl = target?.closest<HTMLElement>('[data-node-id]');
      const nodeId = nodeEl?.dataset.nodeId ?? null;
      let timer: ReturnType<typeof setTimeout> | null = null;

      if (!nodeId && emptyTapTracker) {
        const now = performance.now();
        if (
          now - emptyTapTracker.lastTime <= DOUBLE_TAP_WINDOW_MS &&
          Math.hypot(e.clientX - emptyTapTracker.x, e.clientY - emptyTapTracker.y) <= 32
        ) {
          oneFingerZoomState = {
            pointerId: e.pointerId,
            anchorX: emptyTapTracker.x,
            anchorY: emptyTapTracker.y,
            lastY: e.clientY,
            hasMoved: false,
          };
          emptyTapTracker = null;
          return;
        }
      }

      // Long-Press on a non-root node arms Drag-and-Drop (and starts Multi-Select if released without dragging)
      if (nodeId && nodeId !== root.id) {
        timer = setTimeout(() => {
          if (pressState && pressState.pointerId === e.pointerId && !pressState.moved) {
            pressState.longPressTriggered = true;
            if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
              navigator.vibrate(15);
            }
            const rawIds = selectedSet.has(nodeId) ? selectedNodeIds : [nodeId];
            const draggableIds = rawIds.filter((id) => id !== root.id);
            if (draggableIds.length > 0) {
              const firstNode = findNodeById(root, draggableIds[0]);
              const label =
                draggableIds.length === 1
                  ? (firstNode?.text ?? 'Knoten')
                  : `${draggableIds.length} Knoten verschieben`;
              dragState = {
                pointerId: e.pointerId,
                targetNodeId: nodeId,
                nodeIds: draggableIds,
                label,
                hasDragged: false,
                clientX: e.clientX,
                clientY: e.clientY,
                dropTargetId: null,
                betweenTarget: null,
              };
            }
          }
        }, NODE_LONG_PRESS_MS);
      }

      pressState = {
        pointerId: e.pointerId,
        nodeId,
        startX: e.clientX,
        startY: e.clientY,
        moved: false,
        longPressTriggered: false,
        timer,
      };
    }
  }

  function handleCanvasPointerMove(e: PointerEvent) {
    const prev = activePointers.get(e.pointerId);
    if (!prev) return;

    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 2 && lastPinchMid && containerEl) {
      const metrics = getPointerPairMetrics();
      if (lastPinchDist > 0) {
        const rect = containerEl.getBoundingClientRect();
        const factor = metrics.dist / lastPinchDist;
        const nextScale = clampScale(scale * factor);
        const ratio = nextScale / scale;

        const midLocalX = metrics.mid.x - rect.left;
        const midLocalY = metrics.mid.y - rect.top;
        const midDeltaX = metrics.mid.x - lastPinchMid.x;
        const midDeltaY = metrics.mid.y - lastPinchMid.y;

        panX = midLocalX - (midLocalX - panX) * ratio + midDeltaX;
        panY = midLocalY - (midLocalY - panY) * ratio + midDeltaY;
        scale = nextScale;
      }
      lastPinchDist = metrics.dist;
      lastPinchMid = metrics.mid;
      return;
    }

    if (activePointers.size === 1) {
      if (oneFingerZoomState && oneFingerZoomState.pointerId === e.pointerId) {
        const stepDy = e.clientY - oneFingerZoomState.lastY;
        oneFingerZoomState.lastY = e.clientY;
        if (
          !oneFingerZoomState.hasMoved &&
          Math.abs(e.clientY - oneFingerZoomState.anchorY) > 4
        ) {
          oneFingerZoomState.hasMoved = true;
        }
        if (oneFingerZoomState.hasMoved && stepDy !== 0) {
          const factor = Math.exp(stepDy * 0.007);
          zoomAtPoint(oneFingerZoomState.anchorX, oneFingerZoomState.anchorY, factor);
        }
        return;
      }

      if (dragState && dragState.pointerId === e.pointerId) {
        dragState.clientX = e.clientX;
        dragState.clientY = e.clientY;
        if (!dragState.hasDragged && pressState) {
          const distFromStart = Math.hypot(
            e.clientX - pressState.startX,
            e.clientY - pressState.startY,
          );
          if (distFromStart > 5) {
            dragState.hasDragged = true;
          }
        }
        if (dragState.hasDragged) {
          updateDropTargetFromCoords(e.clientX, e.clientY);
          updateEdgeScrollVelocity(e.clientX, e.clientY);
        }
        return;
      }

      if (pressState && pressState.pointerId === e.pointerId) {
        const distFromStart = Math.hypot(
          e.clientX - pressState.startX,
          e.clientY - pressState.startY,
        );
        if (distFromStart > MOVE_THRESHOLD_PX) {
          pressState.moved = true;
          clearLongPressTimer();
        }
      }

      if (!pressState || pressState.moved || !pressState.nodeId) {
        panX += dx;
        panY += dy;
      }
    }
  }

  function handleCanvasPointerUp(e: PointerEvent) {
    activePointers.delete(e.pointerId);

    if (activePointers.size < 2) {
      lastPinchDist = 0;
      lastPinchMid = null;
    }

    if (oneFingerZoomState && oneFingerZoomState.pointerId === e.pointerId) {
      const finishedZoom = oneFingerZoomState;
      oneFingerZoomState = null;
      if (!finishedZoom.hasMoved) {
        zoomAtPoint(finishedZoom.anchorX, finishedZoom.anchorY, 1.35);
      }
      return;
    }

    if (dragState && dragState.pointerId === e.pointerId) {
      clearHoverExpandTimer();
      stopEdgeScroll();
      const finishedDrag = dragState;
      dragState = null;

      if (finishedDrag.hasDragged) {
        const anchorId = finishedDrag.betweenTarget
          ? finishedDrag.betweenTarget.parentId
          : finishedDrag.dropTargetId;
        const anchorItem = anchorId ? layout.nodes.find((n) => n.node.id === anchorId) : null;
        const anchorScreenX = anchorItem ? anchorItem.x * scale + panX : null;
        const anchorScreenY = anchorItem ? anchorItem.y * scale + panY : null;

        if (finishedDrag.betweenTarget) {
          restoreTempExpanded(finishedDrag.betweenTarget.parentId);
          onDropNodesBetween(
            finishedDrag.nodeIds,
            finishedDrag.betweenTarget.parentId,
            finishedDrag.betweenTarget.insertIndex,
          );
        } else if (finishedDrag.dropTargetId) {
          restoreTempExpanded(finishedDrag.dropTargetId);
          onDropNodes(finishedDrag.nodeIds, finishedDrag.dropTargetId);
        } else {
          restoreTempExpanded(null);
        }

        if (anchorId && anchorScreenX !== null && anchorScreenY !== null) {
          void preserveAnchorPositionAfterDrop(anchorId, anchorScreenX, anchorScreenY);
        }
      } else {
        onLongPressNode(finishedDrag.targetNodeId);
      }

      clearLongPressTimer();
      pressState = null;
      return;
    }

    if (pressState && pressState.pointerId === e.pointerId) {
      clearLongPressTimer();
      if (
        !pressState.moved &&
        !pressState.longPressTriggered &&
        activePointers.size === 0
      ) {
        if (pressState.nodeId) {
          emptyTapTracker = null;
          onShortTapNode(pressState.nodeId);
        } else {
          onClearSelection();
          emptyTapTracker = { lastTime: performance.now(), x: e.clientX, y: e.clientY };
        }
      }
      pressState = null;
    }
  }

  function zoomAtPoint(clientX: number, clientY: number, factor: number) {
    if (!containerEl) return;
    const rect = containerEl.getBoundingClientRect();
    const pointerX = clientX - rect.left;
    const pointerY = clientY - rect.top;

    const nextScale = clampScale(scale * factor);
    const ratio = nextScale / scale;

    panX = pointerX - (pointerX - panX) * ratio;
    panY = pointerY - (pointerY - panY) * ratio;
    scale = nextScale;
  }

  function handleWheel(e: WheelEvent) {
    e.preventDefault();
    const zoomFactor = e.deltaY < 0 ? 1.1 : 0.9;
    zoomAtPoint(e.clientX, e.clientY, zoomFactor);
  }

  export async function fitToView() {
    await tick();
    if (!containerEl) return;
    const rect = containerEl.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    const cam = computeFitCamera(layout.bounds, rect.width, rect.height, MIN_SCALE, 1.1, 32);
    scale = cam.scale;
    panX = cam.panX;
    panY = cam.panY;
  }

  export function getCamera(): { panX: number; panY: number; scale: number } {
    return { panX, panY, scale };
  }

  export function setCamera(cam: { panX: number; panY: number; scale: number }) {
    cancelPanAnimation();
    panX = cam.panX;
    panY = cam.panY;
    scale = clampScale(cam.scale);
  }

  async function preserveAnchorPositionAfterDrop(
    anchorId: string,
    anchorScreenX: number,
    anchorScreenY: number,
  ) {
    await tick();
    const newAnchorItem = layout.nodes.find((n) => n.node.id === anchorId);
    if (!newAnchorItem) return;
    cancelPanAnimation();
    panX = anchorScreenX - newAnchorItem.x * scale;
    panY = anchorScreenY - newAnchorItem.y * scale;
  }

  export async function centerOnNode(
    nodeId: string,
    align: 'center' | 'right' | 'search' = 'center',
  ) {
    await tick();
    if (!containerEl) return;
    const item = layout.nodes.find((n) => n.node.id === nodeId);
    if (!item) return;
    const rect = containerEl.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    const pad = 24;
    const targetX =
      align === 'right' || align === 'search'
        ? rect.width - pad - (item.x + item.width) * scale
        : rect.width / 2 - (item.x + item.width / 2) * scale;

    let targetY = rect.height / 2 - (item.y + item.height / 2) * scale;
    if (align === 'search' && item.parentId) {
      const parentItem = layout.nodes.find((n) => n.node.id === item.parentId);
      if (parentItem) {
        const parentTop = parentItem.y * scale + targetY;
        const parentBottom = (parentItem.y + parentItem.height) * scale + targetY;

        if (parentTop < pad) {
          const shiftForParent = pad - parentItem.y * scale;
          const nodeBottomAtShift = (item.y + item.height) * scale + shiftForParent;
          targetY =
            nodeBottomAtShift <= rect.height - pad
              ? shiftForParent
              : rect.height - pad - (item.y + item.height) * scale;
        } else if (parentBottom > rect.height - pad) {
          const shiftForParent = rect.height - pad - (parentItem.y + parentItem.height) * scale;
          const nodeTopAtShift = item.y * scale + shiftForParent;
          targetY = nodeTopAtShift >= pad ? shiftForParent : pad - item.y * scale;
        }
      }
    }

    animatePanTo(targetX, targetY);
  }

  function attachMeasureNode(nodeId: string) {
    return (el: HTMLElement) => {
      const update = () => {
        const w = el.offsetWidth;
        const h = el.offsetHeight;
        if (w > 0 && h > 0) {
          const prev = sizeMap.get(nodeId);
          if (!prev || Math.abs(prev.width - w) > 1 || Math.abs(prev.height - h) > 1) {
            sizeMap.set(nodeId, { width: w, height: h });
            sizeVersion += 1;
          }
        }
      };

      const ro = new ResizeObserver(update);
      ro.observe(el);
      requestAnimationFrame(update);

      return () => {
        ro.disconnect();
      };
    };
  }

  onMount(() => {
    void fitToView();
  });

  onDestroy(() => {
    clearLongPressTimer();
    clearPlusTimer();
    clearHoverExpandTimer();
    stopEdgeScroll();
    cancelPanAnimation();
  });
</script>

<svelte:window
  onpointermove={handleWindowPointerMove}
  onpointerup={handleWindowPointerUp}
  onpointercancel={handleWindowPointerUp}
  onkeydown={(e) => {
    if (e.key === 'Escape' && plusMenu) {
      plusMenu = null;
    }
  }}
/>

<div
  bind:this={containerEl}
  class="canvas-viewport"
  role="application"
  aria-label="Mindmap-Arbeitsfläche"
  onpointerdown={handleCanvasPointerDown}
  onpointermove={handleCanvasPointerMove}
  onpointerup={handleCanvasPointerUp}
  onpointercancel={handleCanvasPointerUp}
  onwheel={handleWheel}
  oncontextmenu={(e) => e.preventDefault()}
>
  <div
    class="canvas-world"
    style="transform: translate3d({panX}px, {panY}px, 0) scale({scale});"
  >
    <svg class="edges-layer" aria-hidden="true">
      {#each layout.edges as edge (edge.id)}
        <path
          d={edge.path}
          fill="none"
          stroke={edge.color}
          stroke-width="2.2"
          stroke-opacity="0.65"
          stroke-linecap="round"
        />
      {/each}
    </svg>

    {#each layout.nodes as item (item.node.id)}
      <div
        {@attach attachMeasureNode(item.node.id)}
        data-node-id={item.node.id}
        class={[
          'mindmap-node',
          `depth-${Math.min(item.depth, 4)}`,
          item.depth === 0 && 'is-root',
          selectedSet.has(item.node.id) && 'is-selected',
          activeSearchMatchId === item.node.id && 'is-search-match',
          draggedSet.has(item.node.id) && 'is-dragging',
          dragState?.hasDragged && dragState.dropTargetId === item.node.id && 'is-drop-target',
          item.node.children.length > 0 && 'has-children',
        ]}
        style="transform: translate3d({item.x}px, {item.y}px, 0); --accent: {item.color};"
      >
        <div class="node-content">
          {#if isMultiSelectMode}
            <span
              class={['node-checkbox', selectedSet.has(item.node.id) && 'checked']}
              aria-hidden="true"
            >
              {selectedSet.has(item.node.id) ? '☑' : '☐'}
            </span>
          {/if}
          <span class="node-text">{item.node.text}</span>
          {#if item.hiddenCount > 0}
            <span
              class="node-badge"
              title="{item.hiddenCount} eingeklappte Unterknoten"
            >
              +{item.hiddenCount}
            </span>
          {/if}
        </div>

        {#if !isMultiSelectMode && selectedNodeIds.length === 1 && selectedSet.has(item.node.id) && !dragState?.hasDragged}
          <button
            type="button"
            class="corner-action-btn more"
            data-node-action-btn="true"
            aria-label="Knoten-Menü öffnen"
            onclick={(e) => {
              e.stopPropagation();
              onOpenNodePopover(item.node, { x: e.clientX, y: e.clientY });
            }}
            onpointerdown={(e) => e.stopPropagation()}
          >
            ⋯
          </button>
          <button
            type="button"
            class="corner-action-btn plus"
            data-node-action-btn="true"
            aria-label="Knoten anlegen (kurz: Kind, halten: Drüber/Drunter)"
            onclick={(e) => handlePlusClick(e, item.node.id)}
            onpointerdown={(e) => handlePlusPointerDown(e, item.node.id)}
            onpointermove={handlePlusPointerMove}
            onpointerup={handlePlusPointerUp}
            onpointercancel={handlePlusPointerUp}
            oncontextmenu={(e) => e.preventDefault()}
          >
            +
          </button>
        {/if}
      </div>
    {/each}

    {#if dragState?.hasDragged && dragState.betweenTarget}
      <div
        class="insert-indicator"
        style="transform: translate3d({dragState.betweenTarget.lineX}px, {dragState.betweenTarget.lineY}px, 0); width: {dragState.betweenTarget.lineWidth}px;"
      ></div>
    {/if}
  </div>

  {#if plusMenu}
    <div class="plus-menu-overlay" data-plus-menu="true">
      {#each plusMenu.layout.slots as slot (slot.id)}
        <button
          type="button"
          class={['plus-slot-btn', plusMenu.activeSlotId === slot.id && 'is-hovered']}
          style="transform: translate3d({slot.x}px, {slot.y}px, 0) translate(-50%, -50%);"
          onclick={() => {
            if (!plusMenu) return;
            const nodeId = plusMenu.nodeId;
            plusMenu = null;
            onOpenCreateSheet(nodeId, slot.id === 'above' ? 'add-above' : 'add-below');
          }}
        >
          <span>{slot.icon}</span>
          <span>{slot.label}</span>
        </button>
      {/each}
    </div>
  {/if}

  {#if dragState?.hasDragged}
    <div
      class="drag-ghost"
      style="transform: translate3d({dragState.clientX}px, {dragState.clientY - 54}px, 0) translateX(-50%);"
    >
      {dragState.label}
    </div>
  {/if}
</div>

<style>
  .canvas-viewport {
    position: relative;
    flex: 1;
    width: 100%;
    height: 100%;
    overflow: hidden;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
    background-color: #f8fafc;
    background-image: radial-gradient(#cbd5e1 1px, transparent 1px);
    background-size: 22px 22px;
    cursor: grab;
  }

  .canvas-viewport:active {
    cursor: grabbing;
  }

  .canvas-world {
    position: absolute;
    top: 0;
    left: 0;
    transform-origin: 0 0;
    will-change: transform;
  }

  .edges-layer {
    position: absolute;
    top: 0;
    left: 0;
    width: 1px;
    height: 1px;
    overflow: visible;
    pointer-events: none;
  }

  .mindmap-node {
    position: absolute;
    top: 0;
    left: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    width: max-content;
    min-width: 120px;
    max-width: 340px;
    min-height: 48px;
    padding: 8px 14px;
    border-radius: 14px;
    background: #ffffff;
    border: 2px solid var(--accent);
    box-shadow: 0 2px 8px rgba(15, 23, 42, 0.07);
    color: #0f172a;
    cursor: pointer;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
    transition: box-shadow 0.15s ease, opacity 0.15s ease;
  }

  .mindmap-node.is-root {
    background: var(--accent);
    color: #ffffff;
    font-weight: 700;
    padding: 10px 18px;
    box-shadow: 0 4px 14px rgba(15, 118, 110, 0.25);
  }

  .mindmap-node.depth-0 {
    font-size: 20px;
  }

  .mindmap-node.depth-0 .node-text {
    font-size: 1em;
    line-height: 1.3;
  }

  .mindmap-node.depth-1 {
    font-size: 17px;
    color: var(--accent);
    font-weight: 600;
  }

  .mindmap-node.depth-1 .node-text {
    font-size: 1em;
  }

  .mindmap-node.depth-2 {
    font-size: 15.5px;
    color: var(--accent);
    font-weight: 600;
  }

  .mindmap-node.depth-2 .node-text {
    font-size: 1em;
  }

  .mindmap-node.depth-3 {
    font-size: 14.5px;
    color: var(--accent);
    font-weight: 500;
  }

  .mindmap-node.depth-3 .node-text {
    font-size: 1em;
  }

  .mindmap-node.depth-4 {
    font-size: 14px;
    color: #000000;
    font-weight: 400;
    border-color: #cbd5e1;
    box-shadow: 0 1px 4px rgba(15, 23, 42, 0.05);
  }

  .mindmap-node.depth-4 .node-text {
    font-size: 1em;
  }

  .mindmap-node:active {
    box-shadow: 0 4px 12px rgba(15, 23, 42, 0.14);
  }

  .mindmap-node.is-selected {
    z-index: 30;
    box-shadow:
      0 0 0 3px rgba(15, 118, 110, 0.36),
      0 4px 14px rgba(15, 23, 42, 0.12);
  }

  .mindmap-node.is-search-match {
    background: #fef3c7;
    border-color: #d97706;
    box-shadow:
      0 0 0 4px rgba(245, 158, 11, 0.55),
      0 6px 20px rgba(217, 119, 6, 0.35);
  }

  .mindmap-node.is-root.is-search-match {
    background: #b45309;
    border-color: #f59e0b;
  }

  .mindmap-node.is-dragging {
    opacity: 0.45;
  }

  .mindmap-node.is-drop-target {
    box-shadow:
      0 0 0 4px rgba(2, 132, 199, 0.55),
      0 8px 20px rgba(2, 132, 199, 0.25);
  }

  .node-content {
    display: flex;
    align-items: center;
    gap: 8px;
    flex: 1;
    min-width: 0;
  }

  .node-checkbox {
    flex-shrink: 0;
    font-size: 16px;
    line-height: 1;
    color: #64748b;
  }

  .node-checkbox.checked {
    color: #0f766e;
  }

  .mindmap-node.is-root .node-checkbox {
    color: #ffffff;
  }

  .node-text {
    font-size: 15px;
    line-height: 1.35;
    white-space: pre-wrap;
    overflow-wrap: break-word;
    word-break: normal;
  }

  .node-badge {
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 24px;
    height: 22px;
    padding: 0 6px;
    border-radius: 999px;
    font-size: 12px;
    font-weight: 700;
    background: color-mix(in srgb, var(--accent) 14%, #ffffff);
    color: var(--accent);
    border: 1px solid color-mix(in srgb, var(--accent) 35%, transparent);
  }

  .mindmap-node.is-root .node-badge {
    background: rgba(255, 255, 255, 0.22);
    color: #ffffff;
    border-color: rgba(255, 255, 255, 0.45);
  }

  .corner-action-btn {
    position: absolute;
    right: 0;
    z-index: 20;
    width: 1.6em;
    height: 1.6em;
    padding: 0;
    border-radius: 999px;
    border: 1.5px solid var(--accent);
    background: #ffffff;
    color: var(--accent);
    font-size: 1em;
    font-weight: 700;
    line-height: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 2px 6px rgba(15, 23, 42, 0.18);
    cursor: pointer;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
  }

  .corner-action-btn::before {
    content: '';
    position: absolute;
    inset: -0.55em;
    border-radius: 999px;
  }

  .corner-action-btn.more {
    top: 0;
    transform: translate(42%, -42%);
    color: #334155;
  }

  .corner-action-btn.plus {
    bottom: 0;
    transform: translate(42%, 42%);
    background: color-mix(in srgb, var(--accent) 10%, #ffffff);
  }

  .mindmap-node.is-root .corner-action-btn {
    border-color: #ffffff;
    background: #ffffff;
    color: var(--accent);
  }

  .plus-menu-overlay {
    position: fixed;
    inset: 0;
    z-index: 44;
    pointer-events: none;
  }

  .plus-slot-btn {
    position: fixed;
    top: 0;
    left: 0;
    min-width: 112px;
    min-height: 44px;
    padding: 6px 14px;
    border-radius: 999px;
    border: 2px solid #0f766e;
    background: #ffffff;
    color: #0f172a;
    font-size: 14px;
    font-weight: 700;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    box-shadow: 0 8px 20px rgba(15, 23, 42, 0.2);
    pointer-events: auto;
    cursor: pointer;
  }

  .plus-slot-btn.is-hovered {
    background: #0f766e;
    color: #ffffff;
  }

  .insert-indicator {
    position: absolute;
    top: -2px;
    left: 0;
    height: 4px;
    border-radius: 999px;
    background: #0284c7;
    box-shadow: 0 0 0 3px rgba(2, 132, 199, 0.28);
    pointer-events: none;
  }

  .insert-indicator::before {
    content: '';
    position: absolute;
    left: -5px;
    top: -4px;
    width: 12px;
    height: 12px;
    border-radius: 999px;
    background: #0284c7;
  }

  .drag-ghost {
    position: fixed;
    top: 0;
    left: 0;
    z-index: 45;
    padding: 8px 14px;
    border-radius: 12px;
    background: #0f766e;
    color: #ffffff;
    font-size: 14px;
    font-weight: 600;
    max-width: 240px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    box-shadow: 0 10px 24px rgba(15, 23, 42, 0.28);
    pointer-events: none;
  }
</style>
