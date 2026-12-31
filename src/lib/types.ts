export interface TreeNode {
  id: string;
  text: string;
  children: TreeNode[];
  collapsed: boolean;
}

export interface Mindmap {
  id: string;
  title: string;
  root: TreeNode;
  createdAt: number;
  updatedAt: number;
}

export interface ParseWarning {
  line: number;
  message: string;
}

export interface ParseResult {
  root: TreeNode;
  nodeCount: number;
  warnings: ParseWarning[];
  hasExplicitRoot: boolean;
}

export type SubtreeInspection =
  | {
      kind: 'bullets';
      nodes: TreeNode[];
      warnings: ParseWarning[];
    }
  | {
      kind: 'heading-with-bullets';
      headingText: string;
      firstBulletText: string;
      bulletNodes: TreeNode[];
      warnings: ParseWarning[];
    }
  | {
      kind: 'heading-only';
      headingText: string;
      warnings: ParseWarning[];
    };

export type HeadingImportChoice = 'wrap-heading' | 'skip-heading';
