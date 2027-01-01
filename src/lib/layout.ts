import { countDescendants } from './tree';
import type { TreeNode } from './types';

export interface NodeSize {
  width: number;
  height: number;
}

export interface LayoutNode {
  node: TreeNode;
  parentId: string | null;
  childIndex: number;
  x: number;
  y: number;
  width: number;
  height: number;
  depth: number;
  color: string;
  hiddenCount: number;
}

export interface LayoutEdge {
  id: string;
  path: string;
  color: string;
}

export interface TreeLayout {
  nodes: LayoutNode[];
  edges: LayoutEdge[];
  bounds: {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
    width: number;
    height: number;
  };
}

const LEVEL_COLORS = [
  '#0f766e', // Ebene 0 (Root)
  '#1d4ed8', // Ebene 1 (Blau)
  '#047857', // Ebene 2 (Grün)
  '#b45309', // Ebene 3 (Amber/Braun)
  '#64748b', // Ebene 4+ (Neutral/Schwarz-Text)
];

const H_GAP = 44;
const V_GAP = 14;

function getLevelColor(depth: number): string {
  return LEVEL_COLORS[Math.min(depth, LEVEL_COLORS.length - 1)];
}

function estimateSize(node: TreeNode, depth: number): NodeSize {
  const fontScale = depth === 0 ? 1.25 : depth === 1 ? 1.1 : depth === 2 ? 1.02 : 0.95;
  const maxCharsPerLine = depth === 0 ? 26 : 32;
  const lines = Math.max(1, Math.ceil(node.text.length / maxCharsPerLine));
  const width = Math.min(360, Math.max(140, node.text.length * 8.5 * fontScale + 78));
  const height = Math.max(48, 22 + lines * 20 * fontScale);
  return { width, height };
}

interface SubtreeMeasure {
  node: TreeNode;
  parentId: string | null;
  childIndex: number;
  size: NodeSize;
  subtreeHeight: number;
  depth: number;
  color: string;
  children: SubtreeMeasure[];
}

export function computeTreeLayout(
  root: TreeNode,
  sizeMap: ReadonlyMap<string, NodeSize>,
): TreeLayout {
  function measure(
    node: TreeNode,
    depth: number,
    parentId: string | null,
    childIndex: number,
  ): SubtreeMeasure {
    const color = getLevelColor(depth);
    const size = sizeMap.get(node.id) ?? estimateSize(node, depth);
    const visibleChildren = node.collapsed ? [] : node.children;
    const childMeasures = visibleChildren.map((child, idx) =>
      measure(child, depth + 1, node.id, idx),
    );

    let subtreeHeight = size.height;
    if (childMeasures.length > 0) {
      const childrenTotal =
        childMeasures.reduce((sum, c) => sum + c.subtreeHeight, 0) +
        (childMeasures.length - 1) * V_GAP;
      subtreeHeight = Math.max(size.height, childrenTotal);
    }

    return {
      node,
      parentId,
      childIndex,
      size,
      subtreeHeight,
      depth,
      color,
      children: childMeasures,
    };
  }

  const rootMeasure = measure(root, 0, null, 0);
  const nodes: LayoutNode[] = [];
  const edges: LayoutEdge[] = [];

  function place(
    item: SubtreeMeasure,
    x: number,
    topY: number,
  ): { centerY: number } {
    const nodeY = topY + (item.subtreeHeight - item.size.height) / 2;
    const centerY = nodeY + item.size.height / 2;

    nodes.push({
      node: item.node,
      parentId: item.parentId,
      childIndex: item.childIndex,
      x,
      y: nodeY,
      width: item.size.width,
      height: item.size.height,
      depth: item.depth,
      color: item.color,
      hiddenCount: item.node.collapsed && item.node.children.length > 0
        ? countDescendants(item.node)
        : 0,
    });

    if (item.children.length > 0) {
      const childrenTotal =
        item.children.reduce((sum, c) => sum + c.subtreeHeight, 0) +
        (item.children.length - 1) * V_GAP;
      let childTopY = topY + (item.subtreeHeight - childrenTotal) / 2;
      const childX = x + item.size.width + H_GAP;
      const startX = x + item.size.width;

      for (const child of item.children) {
        const { centerY: childCenterY } = place(child, childX, childTopY);
        const cx1 = startX + H_GAP * 0.55;
        const cx2 = childX - H_GAP * 0.55;
        const path = `M ${startX} ${centerY} C ${cx1} ${centerY}, ${cx2} ${childCenterY}, ${childX} ${childCenterY}`;

        edges.push({
          id: `${item.node.id}->${child.node.id}`,
          path,
          color: child.color,
        });

        childTopY += child.subtreeHeight + V_GAP;
      }
    }

    return { centerY };
  }

  place(rootMeasure, 0, 0);

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + n.width);
    maxY = Math.max(maxY, n.y + n.height);
  }

  return {
    nodes,
    edges,
    bounds: {
      minX: Number.isFinite(minX) ? minX : 0,
      minY: Number.isFinite(minY) ? minY : 0,
      maxX: Number.isFinite(maxX) ? maxX : 200,
      maxY: Number.isFinite(maxY) ? maxY : 60,
      width: Number.isFinite(maxX - minX) ? maxX - minX : 200,
      height: Number.isFinite(maxY - minY) ? maxY - minY : 60,
    },
  };
}

export interface FitCameraResult {
  panX: number;
  panY: number;
  scale: number;
}

export function computeFitCamera(
  bounds: TreeLayout['bounds'],
  viewportWidth: number,
  viewportHeight: number,
  minScale = 0.25,
  maxScale = 1.1,
  padding = 32,
): FitCameraResult {
  const availW = Math.max(80, viewportWidth - padding * 2);
  const availH = Math.max(80, viewportHeight - padding * 2);
  const rawScale = Math.min(
    maxScale,
    availW / Math.max(1, bounds.width),
    availH / Math.max(1, bounds.height),
  );
  const scale = Math.min(maxScale, Math.max(minScale, rawScale));
  const panX = padding - bounds.minX * scale + Math.max(0, (availW - bounds.width * scale) / 2);
  const panY = padding - bounds.minY * scale + Math.max(0, (availH - bounds.height * scale) / 2);
  return { panX, panY, scale };
}
