import { createNodeId } from './parser';
import type { TreeNode } from './types';

export function cloneTree(node: TreeNode): TreeNode {
  return {
    id: node.id,
    text: node.text,
    collapsed: node.collapsed,
    children: node.children.map(cloneTree),
  };
}

export function cloneTreeWithNewIds(node: TreeNode): TreeNode {
  return {
    id: createNodeId(),
    text: node.text,
    collapsed: node.collapsed,
    children: node.children.map(cloneTreeWithNewIds),
  };
}

export function findNodeById(node: TreeNode, id: string): TreeNode | null {
  if (node.id === id) {
    return node;
  }
  for (const child of node.children) {
    const found = findNodeById(child, id);
    if (found) {
      return found;
    }
  }
  return null;
}

export function getNodeDepth(root: TreeNode, id: string, currentDepth = 0): number {
  if (root.id === id) {
    return currentDepth;
  }
  for (const child of root.children) {
    const depth = getNodeDepth(child, id, currentDepth + 1);
    if (depth !== -1) {
      return depth;
    }
  }
  return -1;
}

export function countDescendants(node: TreeNode): number {
  let count = 0;
  for (const child of node.children) {
    count += 1 + countDescendants(child);
  }
  return count;
}

export function countAllNodes(node: TreeNode): number {
  return 1 + countDescendants(node);
}

/**
 * Toggles only the target node's own `collapsed` flag.
 * All descendant `collapsed` states remain untouched so re-expanding restores them.
 */
export function toggleNodeCollapsed(root: TreeNode, nodeId: string): TreeNode {
  if (root.id === nodeId) {
    if (root.children.length === 0) {
      return root;
    }
    return {
      ...root,
      collapsed: !root.collapsed,
    };
  }
  let changed = false;
  const children = root.children.map((child) => {
    const updated = toggleNodeCollapsed(child, nodeId);
    if (updated !== child) {
      changed = true;
    }
    return updated;
  });
  return changed ? { ...root, children } : root;
}

/**
 * Long-press behavior:
 * - If target node is collapsed (and has children): recursively expands all levels (`collapsed = false`).
 * - If target node is open: recursively collapses all levels (`collapsed = true`), discarding inner state.
 */
export function toggleSubtreeRecursive(root: TreeNode, nodeId: string): TreeNode {
  const target = findNodeById(root, nodeId);
  if (!target || target.children.length === 0) {
    return root;
  }
  return target.collapsed
    ? expandSubtreeRecursive(root, nodeId)
    : collapseSubtreeRecursive(root, nodeId);
}

/**
 * Recursively collapses the target node and all of its descendants (`collapsed = true`),
 * discarding any previous open/collapsed state inside that branch.
 */
export function collapseSubtreeRecursive(root: TreeNode, nodeId: string): TreeNode {
  if (root.id === nodeId) {
    return setSubtreeCollapsed(root, true);
  }
  let changed = false;
  const children = root.children.map((child) => {
    const updated = collapseSubtreeRecursive(child, nodeId);
    if (updated !== child) {
      changed = true;
    }
    return updated;
  });
  return changed ? { ...root, children } : root;
}

/**
 * Recursively expands the target node and all of its descendants (`collapsed = false`).
 */
export function expandSubtreeRecursive(root: TreeNode, nodeId: string): TreeNode {
  if (root.id === nodeId) {
    return setSubtreeCollapsed(root, false);
  }
  let changed = false;
  const children = root.children.map((child) => {
    const updated = expandSubtreeRecursive(child, nodeId);
    if (updated !== child) {
      changed = true;
    }
    return updated;
  });
  return changed ? { ...root, children } : root;
}

export function setSubtreeCollapsed(node: TreeNode, collapsed: boolean): TreeNode {
  return {
    ...node,
    collapsed,
    children: node.children.map((child) => setSubtreeCollapsed(child, collapsed)),
  };
}

export function collapseAllNodes(root: TreeNode): TreeNode {
  return setSubtreeCollapsed(root, true);
}

/**
 * Appends new child nodes to the end of `targetId.children` and opens `targetId`
 * so the newly added nodes are immediately visible. Existing children are preserved.
 */
export function appendChildrenToNode(
  root: TreeNode,
  targetId: string,
  newChildren: TreeNode[],
): TreeNode {
  if (newChildren.length === 0) {
    return root;
  }
  if (root.id === targetId) {
    return {
      ...root,
      collapsed: false,
      children: [...root.children, ...newChildren],
    };
  }
  let changed = false;
  const children = root.children.map((child) => {
    const updated = appendChildrenToNode(child, targetId, newChildren);
    if (updated !== child) {
      changed = true;
    }
    return updated;
  });
  return changed ? { ...root, children } : root;
}

/**
 * Deletes a non-root node and all of its descendants from the tree.
 * Returns the updated root and the parent node's id (or null if not found / root).
 */
export function deleteNodeById(
  root: TreeNode,
  nodeId: string,
): { root: TreeNode; parentId: string | null } {
  if (root.id === nodeId) {
    return { root, parentId: null };
  }

  let deletedParentId: string | null = null;

  function visit(node: TreeNode): TreeNode {
    if (deletedParentId !== null) {
      return node;
    }
    const idx = node.children.findIndex((c) => c.id === nodeId);
    if (idx !== -1) {
      deletedParentId = node.id;
      return {
        ...node,
        children: node.children.filter((c) => c.id !== nodeId),
      };
    }
    let changed = false;
    const nextChildren = node.children.map((child) => {
      const updated = visit(child);
      if (updated !== child) {
        changed = true;
      }
      return updated;
    });
    return changed ? { ...node, children: nextChildren } : node;
  }

  const nextRoot = visit(root);
  return { root: nextRoot, parentId: deletedParentId };
}

/**
 * Deletes all non-root nodes whose ids are in `nodeIds` (and their descendants).
 */
export function deleteNodesByIds(root: TreeNode, nodeIds: ReadonlySet<string>): TreeNode {
  if (nodeIds.size === 0) return root;

  function visit(node: TreeNode): TreeNode {
    const filtered = node.children.filter((c) => !nodeIds.has(c.id));
    let changed = filtered.length !== node.children.length;
    const nextChildren = filtered.map((child) => {
      const updated = visit(child);
      if (updated !== child) {
        changed = true;
      }
      return updated;
    });
    return changed ? { ...node, children: nextChildren } : node;
  }

  return visit(root);
}

/**
 * Collects nodes matching `nodeIds` in pre-order tree traversal order.
 */
export function collectNodesInOrder(root: TreeNode, nodeIds: ReadonlySet<string>): TreeNode[] {
  const result: TreeNode[] = [];
  function visit(node: TreeNode) {
    if (nodeIds.has(node.id)) {
      result.push(node);
    }
    for (const child of node.children) {
      visit(child);
    }
  }
  visit(root);
  return result;
}

export function isNodeOrDescendant(node: TreeNode, targetId: string): boolean {
  if (node.id === targetId) return true;
  return node.children.some((c) => isNodeOrDescendant(c, targetId));
}

export function canMoveNodesToTarget(
  root: TreeNode,
  nodeIds: ReadonlySet<string>,
  targetId: string,
): boolean {
  if (nodeIds.size === 0 || nodeIds.has(root.id) || nodeIds.has(targetId)) {
    return false;
  }
  const targetExists = findNodeById(root, targetId) !== null;
  if (!targetExists) return false;

  const movingNodes = collectNodesInOrder(root, nodeIds);
  for (const n of movingNodes) {
    if (isNodeOrDescendant(n, targetId)) {
      return false;
    }
  }
  return true;
}

/**
 * Moves all nodes in `nodeIds` (in tree order) under `targetId` (appending to its children
 * and opening `targetId`). Rejects cycles (moving a node into itself or its own descendant).
 */
export function moveNodesToTarget(
  root: TreeNode,
  nodeIds: ReadonlySet<string>,
  targetId: string,
): TreeNode {
  if (!canMoveNodesToTarget(root, nodeIds, targetId)) {
    return root;
  }
  const nodesToMove = collectNodesInOrder(root, nodeIds);
  const withoutMoved = deleteNodesByIds(root, nodeIds);
  return appendChildrenToNode(withoutMoved, targetId, nodesToMove);
}

/**
 * Moves all nodes in `nodeIds` (in tree order) into `parentId.children` at `insertIndex`,
 * adjusting for any nodes that were already children of `parentId` before `insertIndex`.
 */
export function moveNodesToParentAtIndex(
  root: TreeNode,
  nodeIds: ReadonlySet<string>,
  parentId: string,
  insertIndex: number,
): TreeNode {
  if (!canMoveNodesToTarget(root, nodeIds, parentId)) {
    return root;
  }
  const parentBefore = findNodeById(root, parentId);
  if (!parentBefore) return root;

  let countBefore = 0;
  for (let i = 0; i < Math.min(insertIndex, parentBefore.children.length); i++) {
    if (nodeIds.has(parentBefore.children[i].id)) {
      countBefore += 1;
    }
  }
  const adjustedIndex = Math.max(0, insertIndex - countBefore);

  const nodesToMove = collectNodesInOrder(root, nodeIds);
  const withoutMoved = deleteNodesByIds(root, nodeIds);

  function insertAt(node: TreeNode): TreeNode {
    if (node.id === parentId) {
      const clamped = Math.min(adjustedIndex, node.children.length);
      const nextChildren = [
        ...node.children.slice(0, clamped),
        ...nodesToMove,
        ...node.children.slice(clamped),
      ];
      return {
        ...node,
        collapsed: false,
        children: nextChildren,
      };
    }
    let changed = false;
    const children = node.children.map((c) => {
      const updated = insertAt(c);
      if (updated !== c) changed = true;
      return updated;
    });
    return changed ? { ...node, children } : node;
  }

  return insertAt(withoutMoved);
}

export function addChildToNode(
  root: TreeNode,
  parentId: string,
  newChild: TreeNode,
): TreeNode {
  return appendChildrenToNode(root, parentId, [newChild]);
}

export function addSiblingAfterNode(
  root: TreeNode,
  siblingId: string,
  newSibling: TreeNode,
): TreeNode {
  return insertNodesRelative(root, siblingId, [newSibling], 'after');
}

export function insertNodesAbove(
  root: TreeNode,
  siblingId: string,
  nodesToInsert: TreeNode[],
): TreeNode {
  return insertNodesRelative(root, siblingId, nodesToInsert, 'before');
}

export function insertNodesBelow(
  root: TreeNode,
  siblingId: string,
  nodesToInsert: TreeNode[],
): TreeNode {
  return insertNodesRelative(root, siblingId, nodesToInsert, 'after');
}

function insertNodesRelative(
  root: TreeNode,
  siblingId: string,
  nodesToInsert: TreeNode[],
  position: 'before' | 'after',
): TreeNode {
  if (root.id === siblingId || nodesToInsert.length === 0) {
    return root;
  }

  function visit(node: TreeNode): TreeNode {
    const idx = node.children.findIndex((c) => c.id === siblingId);
    if (idx !== -1) {
      const insertAt = position === 'before' ? idx : idx + 1;
      const nextChildren = [
        ...node.children.slice(0, insertAt),
        ...nodesToInsert,
        ...node.children.slice(insertAt),
      ];
      return { ...node, children: nextChildren };
    }
    let changed = false;
    const nextChildren = node.children.map((c) => {
      const u = visit(c);
      if (u !== c) changed = true;
      return u;
    });
    return changed ? { ...node, children: nextChildren } : node;
  }

  return visit(root);
}

export function renameNodeById(
  root: TreeNode,
  nodeId: string,
  newText: string,
): TreeNode {
  if (root.id === nodeId) {
    return { ...root, text: newText };
  }
  let changed = false;
  const children = root.children.map((c) => {
    const u = renameNodeById(c, nodeId, newText);
    if (u !== c) changed = true;
    return u;
  });
  return changed ? { ...root, children } : root;
}

export function expandAllNodes(root: TreeNode): TreeNode {
  return setSubtreeCollapsed(root, false);
}

export function findMatchingNodeIds(root: TreeNode, query: string): string[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const matches: string[] = [];
  function visit(node: TreeNode) {
    if (node.text.toLowerCase().includes(q)) {
      matches.push(node.id);
    }
    for (const child of node.children) {
      visit(child);
    }
  }
  visit(root);
  return matches;
}

export function getAncestorIds(root: TreeNode, targetId: string): string[] | null {
  function visit(node: TreeNode, path: string[]): string[] | null {
    if (node.id === targetId) {
      return path;
    }
    for (const child of node.children) {
      const found = visit(child, [...path, node.id]);
      if (found) return found;
    }
    return null;
  }
  return visit(root, []);
}

/**
 * Expands only the collapsed ancestors along the path to `targetId` and returns
 * a map of ancestor IDs whose `collapsed` flag was changed from `true` to `false`.
 */
export function expandPathForSearch(
  root: TreeNode,
  targetId: string,
): { root: TreeNode; changedCollapsedMap: Map<string, boolean> } {
  const ancestorIds = getAncestorIds(root, targetId);
  if (!ancestorIds || ancestorIds.length === 0) {
    return { root, changedCollapsedMap: new Map() };
  }
  const ancestorSet = new Set(ancestorIds);
  const changedCollapsedMap = new Map<string, boolean>();

  function visit(node: TreeNode): TreeNode {
    let nextNode = node;
    if (ancestorSet.has(node.id) && node.collapsed) {
      changedCollapsedMap.set(node.id, true);
      nextNode = { ...node, collapsed: false };
    }
    let changed = nextNode !== node;
    const nextChildren = nextNode.children.map((c) => {
      const u = visit(c);
      if (u !== c) changed = true;
      return u;
    });
    return changed ? { ...nextNode, children: nextChildren } : node;
  }

  return { root: visit(root), changedCollapsedMap };
}

/**
 * Restores `collapsed` flags recorded in `savedMap`, skipping any node IDs
 * that the user manually modified while search was active.
 */
export function restoreSearchCollapsed(
  root: TreeNode,
  savedMap: ReadonlyMap<string, boolean>,
  manuallyModifiedIds: ReadonlySet<string>,
): TreeNode {
  if (savedMap.size === 0) return root;

  function visit(node: TreeNode): TreeNode {
    let nextNode = node;
    const saved = savedMap.get(node.id);
    if (saved !== undefined && !manuallyModifiedIds.has(node.id)) {
      if (node.collapsed !== saved) {
        nextNode = { ...node, collapsed: saved };
      }
    }
    let changed = nextNode !== node;
    const nextChildren = nextNode.children.map((c) => {
      const u = visit(c);
      if (u !== c) changed = true;
      return u;
    });
    return changed ? { ...nextNode, children: nextChildren } : node;
  }

  return visit(root);
}
