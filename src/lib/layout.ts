import { countDescendants } from './tree';
import type { TreeNode } from './types';

export interface NodeSize {
  width: number;
  height: number;
}

export interface LayoutNode {
  node: TreeNode;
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

const BRANCH_COLORS = [
  '#0284c7', // sky-600
  '#059669', // emerald-600
  '#d97706', // amber-600
  '#7c3aed', // violet-600
  '#e11d48', // rose-600
  '#0d9488', // teal-600
  '#2563eb', // blue-600
  '#c026d3', // fuchsia-600
];

const ROOT_COLOR = '#0f766e'; // teal-700
const H_GAP = 44;
const V_GAP = 14;

function estimateSize(node: TreeNode, isRoot: boolean): NodeSize {
  const maxCharsPerLine = isRoot ? 30 : 32;
  const lines = Math.max(1, Math.ceil(node.text.length / maxCharsPerLine));
  const width = Math.min(340, Math.max(140, node.text.length * 8.5 + 78));
  const height = Math.max(48, 22 + lines * 20);
  return { width, height };
}

interface SubtreeMeasure {
  node: TreeNode;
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
  function measure(node: TreeNode, depth: number, color: string): SubtreeMeasure {
    const size = sizeMap.get(node.id) ?? estimateSize(node, depth === 0);
    const visibleChildren = node.collapsed ? [] : node.children;
    const childMeasures = visibleChildren.map((child, idx) => {
      const childColor = depth === 0 ? BRANCH_COLORS[idx % BRANCH_COLORS.length] : color;
      return measure(child, depth + 1, childColor);
    });

    let subtreeHeight = size.height;
    if (childMeasures.length > 0) {
      const childrenTotal =
        childMeasures.reduce((sum, c) => sum + c.subtreeHeight, 0) +
        (childMeasures.length - 1) * V_GAP;
      subtreeHeight = Math.max(size.height, childrenTotal);
    }

    return {
      node,
      size,
      subtreeHeight,
      depth,
      color,
      children: childMeasures,
    };
  }

  const rootMeasure = measure(root, 0, ROOT_COLOR);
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
