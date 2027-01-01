import type {
  HeadingImportChoice,
  ParseResult,
  ParseWarning,
  SubtreeInspection,
  TreeNode,
} from './types';

const BULLET_REGEX = /^( *)-\s+(.+)$/;
const FENCE_REGEX = /^\s*```[a-zA-Z0-9_-]*\s*$/;
const HEADING_PREFIX_REGEX = /^#+\s+/;
const SEPARATOR_REGEX = /^-{3,}$/;

let idCounter = 0;

export function createNodeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  idCounter += 1;
  return `node-${Date.now().toString(36)}-${idCounter}`;
}

export function createTreeNode(text: string, children: TreeNode[] = [], collapsed = true): TreeNode {
  return {
    id: createNodeId(),
    text,
    children,
    collapsed,
  };
}

interface NormalizedLine {
  lineNumber: number;
  text: string;
}

interface BulletEntry {
  lineNumber: number;
  indent: number;
  text: string;
}

function preprocessLines(input: string): NormalizedLine[] {
  const rawLines = input.split(/\r?\n/);
  const result: NormalizedLine[] = [];

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i].replace(/\t/g, '  ');
    if (FENCE_REGEX.test(line)) {
      continue;
    }
    if (line.trim() === '') {
      continue;
    }
    result.push({
      lineNumber: i + 1,
      text: line,
    });
  }

  return result;
}

function stripHeadingPrefix(line: string): string {
  return line.trim().replace(HEADING_PREFIX_REGEX, '').trim();
}

function normalizeIndentation(bullets: BulletEntry[]): BulletEntry[] {
  const positiveIndents = bullets.map((b) => b.indent).filter((n) => n > 0);
  if (positiveIndents.length === 0) {
    return bullets;
  }

  const minPositive = Math.min(...positiveIndents);
  if (minPositive >= 4 && positiveIndents.every((n) => n % minPositive === 0)) {
    return bullets.map((b) => ({
      ...b,
      indent: (b.indent / minPositive) * 2,
    }));
  }

  return bullets;
}

function buildForestFromBullets(
  rawBullets: BulletEntry[],
  warnings: ParseWarning[],
  rootTitleForWarning: string,
): { children: TreeNode[]; nodeCount: number } {
  const bullets = normalizeIndentation(rawBullets);
  const virtualRoot = createTreeNode(rootTitleForWarning, [], true);
  const stack: Array<{ node: TreeNode; level: number }> = [{ node: virtualRoot, level: 0 }];
  let nodeCount = 0;

  for (const bullet of bullets) {
    const level = Math.floor(bullet.indent / 2) + 1;

    while (stack.length > 1 && stack[stack.length - 1].level >= level) {
      stack.pop();
    }

    const parent = stack[stack.length - 1];
    if (level > parent.level + 1) {
      warnings.push({
        line: bullet.lineNumber,
        message: `Ebenen-Sprung in Zeile ${bullet.lineNumber}: „${bullet.text}“ wurde unter „${parent.node.text}“ eingehängt.`,
      });
    }

    const node = createTreeNode(bullet.text, [], true);
    parent.node.children.push(node);
    stack.push({ node, level });
    nodeCount += 1;
  }

  return { children: virtualRoot.children, nodeCount };
}

function extractBullets(
  lines: NormalizedLine[],
  warnings: ParseWarning[],
): BulletEntry[] {
  const bullets: BulletEntry[] = [];

  for (const line of lines) {
    const match = BULLET_REGEX.exec(line.text);
    if (match) {
      const text = match[2].trim();
      if (text.length > 0) {
        bullets.push({
          lineNumber: line.lineNumber,
          indent: match[1].length,
          text,
        });
      }
      continue;
    }

    if (!SEPARATOR_REGEX.test(line.text.trim())) {
      warnings.push({
        line: line.lineNumber,
        message: `Zeile ${line.lineNumber} ohne Bullet-Marker wurde ignoriert: „${line.text.trim()}“.`,
      });
    }
  }

  return bullets;
}

export function parseMarkdown(input: string, fallbackTitle = 'Neue Mindmap'): ParseResult {
  const lines = preprocessLines(input);
  if (lines.length === 0) {
    throw new Error('Die Eingabe ist leer. Bitte füge ein gültiges Markdown-Outline ein.');
  }

  const warnings: ParseWarning[] = [];
  const firstLine = lines[0];
  const firstIsBullet = BULLET_REGEX.test(firstLine.text);

  let rootTitle: string;
  let hasExplicitRoot: boolean;
  let bodyLines: NormalizedLine[];

  if (firstIsBullet) {
    hasExplicitRoot = false;
    rootTitle = fallbackTitle.trim() || 'Neue Mindmap';
    bodyLines = lines;
  } else {
    if (SEPARATOR_REGEX.test(firstLine.text.trim())) {
      throw new Error('Die Eingabe enthält keine gültigen Knoten.');
    }
    hasExplicitRoot = true;
    rootTitle = stripHeadingPrefix(firstLine.text);
    if (!rootTitle) {
      throw new Error('Der Root-Titel darf nicht leer sein.');
    }
    bodyLines = lines.slice(1);
  }

  const bullets = extractBullets(bodyLines, warnings);
  if (!hasExplicitRoot && bullets.length === 0) {
    throw new Error('Es konnten keine gültigen Bullet-Knoten erkannt werden.');
  }

  const { children, nodeCount } = buildForestFromBullets(bullets, warnings, rootTitle);
  const root = createTreeNode(rootTitle, children, true);

  return {
    root,
    nodeCount: nodeCount + 1,
    warnings,
    hasExplicitRoot,
  };
}

export function inspectSubtreePaste(input: string): SubtreeInspection {
  const lines = preprocessLines(input);
  if (lines.length === 0) {
    throw new Error('Die Eingabe ist leer. Bitte füge Unterknoten ein.');
  }

  const warnings: ParseWarning[] = [];
  const firstLine = lines[0];

  if (BULLET_REGEX.test(firstLine.text)) {
    const bullets = extractBullets(lines, warnings);
    if (bullets.length === 0) {
      throw new Error('Es konnten keine gültigen Bullet-Knoten erkannt werden.');
    }
    const { children } = buildForestFromBullets(bullets, warnings, 'Unterknoten');
    return {
      kind: 'bullets',
      nodes: children,
      warnings,
    };
  }

  if (SEPARATOR_REGEX.test(firstLine.text.trim())) {
    throw new Error('Die Eingabe enthält keine gültigen Knoten.');
  }

  const headingText = stripHeadingPrefix(firstLine.text);
  if (!headingText) {
    throw new Error('Die erste Zeile enthält keinen gültigen Text.');
  }

  const remainingLines = lines.slice(1);
  const bulletLinesExist = remainingLines.some((l) => BULLET_REGEX.test(l.text));

  if (!bulletLinesExist) {
    const combined = [headingText, ...remainingLines.map((l) => l.text.trim()).filter((t) => !SEPARATOR_REGEX.test(t))]
      .join(' ')
      .trim();
    return {
      kind: 'heading-only',
      headingText: combined || headingText,
      warnings,
    };
  }

  const bullets = extractBullets(remainingLines, warnings);
  const { children } = buildForestFromBullets(bullets, warnings, headingText);

  return {
    kind: 'heading-with-bullets',
    headingText,
    firstBulletText: children[0]?.text ?? '',
    bulletNodes: children,
    warnings,
  };
}

export function resolveSubtreeImport(
  inspection: SubtreeInspection,
  choice?: HeadingImportChoice,
): TreeNode[] {
  if (inspection.kind === 'bullets') {
    return inspection.nodes;
  }

  if (inspection.kind === 'heading-only') {
    return [createTreeNode(inspection.headingText, [], true)];
  }

  if (choice === 'skip-heading') {
    return inspection.bulletNodes;
  }

  return [createTreeNode(inspection.headingText, inspection.bulletNodes, true)];
}

export function exportSubtreeAsMarkdown(node: TreeNode): string {
  const lines: string[] = [node.text];

  function visit(children: TreeNode[], depth: number): void {
    const indent = '  '.repeat(depth - 1);
    for (const child of children) {
      lines.push(`${indent}- ${child.text}`);
      if (child.children.length > 0) {
        visit(child.children, depth + 1);
      }
    }
  }

  visit(node.children, 1);
  return lines.join('\n');
}

export function exportNodesAsMarkdown(nodes: TreeNode[]): string {
  if (nodes.length === 0) return '';
  if (nodes.length === 1) return exportSubtreeAsMarkdown(nodes[0]);

  const lines: string[] = [];
  function visit(children: TreeNode[], depth: number): void {
    const indent = '  '.repeat(depth - 1);
    for (const child of children) {
      lines.push(`${indent}- ${child.text}`);
      if (child.children.length > 0) {
        visit(child.children, depth + 1);
      }
    }
  }

  visit(nodes, 1);
  return lines.join('\n');
}
