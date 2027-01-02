import { describe, expect, it } from 'vitest';
import { computeFitCamera, computeTreeLayout, findDragBetweenTarget } from '../src/lib/layout';
import { computeSyncDecision, hashMarkdownContent } from '../src/lib/gdrive';
import {
  exportNodesAsMarkdown,
  exportSubtreeAsMarkdown,
  inspectSubtreePaste,
  parseMarkdown,
  resolveSubtreeImport,
} from '../src/lib/parser';
import { computePlusMenuLayout, hitTestPlusMenuSlot } from '../src/lib/radialMenu';
import {
  addChildToNode,
  addSiblingAfterNode,
  appendChildrenToNode,
  collapseAllNodes,
  collapseSubtreeRecursive,
  deleteNodeById,
  deleteNodesByIds,
  expandAllNodes,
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
  toggleNodeCollapsed,
  toggleSubtreeRecursive,
} from '../src/lib/tree';
import type { TreeNode } from '../src/lib/types';

describe('Markdown Outliner Parser', () => {
  it('parses root without # and nested 2-space hierarchy with all nodes initially collapsed', () => {
    const md = `Elektroauto-Vergleich
- Aktiv
  - Skoda Elroq
    - Länge: 4,49 m
  - VW ID.3
- Aussortiert
  - VW e-Golf`;

    const res = parseMarkdown(md);
    expect(res.hasExplicitRoot).toBe(true);
    expect(res.root.text).toBe('Elektroauto-Vergleich');
    expect(res.root.collapsed).toBe(true);
    expect(res.nodeCount).toBe(7);
    expect(res.warnings).toHaveLength(0);

    const aktiv = res.root.children[0];
    expect(aktiv.text).toBe('Aktiv');
    expect(aktiv.collapsed).toBe(true);
    expect(aktiv.children[0].text).toBe('Skoda Elroq');
    expect(aktiv.children[0].children[0].text).toBe('Länge: 4,49 m');
    expect(aktiv.children[0].children[0].collapsed).toBe(true);
  });

  it('strips optional leading # from root title and ignores code fences and blank lines', () => {
    const md = `\`\`\`markdown
# Elektroauto-Vergleich

- Aktiv
  - Skoda Elroq

\`\`\``;

    const res = parseMarkdown(md);
    expect(res.hasExplicitRoot).toBe(true);
    expect(res.root.text).toBe('Elektroauto-Vergleich');
    expect(res.root.children).toHaveLength(1);
    expect(res.root.children[0].children[0].text).toBe('Skoda Elroq');
  });

  it('uses fallbackTitle when first line starts with a bullet', () => {
    const md = `- Punkt A
  - Unterpunkt A1
- Punkt B`;

    const res = parseMarkdown(md, 'Meine Liste');
    expect(res.hasExplicitRoot).toBe(false);
    expect(res.root.text).toBe('Meine Liste');
    expect(res.root.children).toHaveLength(2);
    expect(res.root.children[0].children[0].text).toBe('Unterpunkt A1');
  });

  it('converts tabs to 2 spaces and normalizes consistent 4-space indentation', () => {
    const mdTabs = `Root
- A
\t- B
\t\t- C`;
    const resTabs = parseMarkdown(mdTabs);
    expect(resTabs.root.children[0].children[0].children[0].text).toBe('C');

    const mdFourSpaces = `Root
- Ebene 1
    - Ebene 2
        - Ebene 3`;
    const resFour = parseMarkdown(mdFourSpaces);
    expect(resFour.warnings).toHaveLength(0);
    expect(resFour.root.children[0].text).toBe('Ebene 1');
    expect(resFour.root.children[0].children[0].text).toBe('Ebene 2');
    expect(resFour.root.children[0].children[0].children[0].text).toBe('Ebene 3');
  });

  it('safely handles hyphens in text, negative numbers (-10 °C), and --- separators', () => {
    const md = `E-Auto - Vergleich
- Reichweite bei -10 °C
  - E-Auto - Vergleich im Winter
---
- -10 °C Testfahrt`;

    const res = parseMarkdown(md);
    expect(res.root.text).toBe('E-Auto - Vergleich');
    expect(res.root.children).toHaveLength(2);
    expect(res.root.children[0].text).toBe('Reichweite bei -10 °C');
    expect(res.root.children[0].children[0].text).toBe('E-Auto - Vergleich im Winter');
    expect(res.root.children[1].text).toBe('-10 °C Testfahrt');
    expect(res.warnings).toHaveLength(0);
  });

  it('attaches level jumps fault-tolerantly under last valid parent with a warning', () => {
    const md = `Root
- Ebene 1
    - Direkt Ebene 3
      - Ebene 4 unter Ebene 3`;

    const res = parseMarkdown(md);
    expect(res.warnings.length).toBeGreaterThanOrEqual(1);
    expect(res.root.children[0].text).toBe('Ebene 1');
    expect(res.root.children[0].children[0].text).toBe('Direkt Ebene 3');
    expect(res.root.children[0].children[0].children[0].text).toBe('Ebene 4 unter Ebene 3');
  });

  it('throws clear errors on empty or unreadable input', () => {
    expect(() => parseMarkdown('')).toThrow();
    expect(() => parseMarkdown('   \n  \n```markdown\n```')).toThrow();
    expect(() => parseMarkdown('---')).toThrow();
  });
});

describe('Relative Subtree Import', () => {
  it('appends imported bullets at depth 4 -> depth 5 and 6 while preserving existing children', () => {
    const base = parseMarkdown(`Root
- L1
  - L2
    - L3
      - L4
        - Existing L5`);

    const l4Node = base.root.children[0].children[0].children[0].children[0];
    expect(getNodeDepth(base.root, l4Node.id)).toBe(4);

    const inspection = inspectSubtreePaste(`- New L5
  - New L6`);
    expect(inspection.kind).toBe('bullets');

    const newNodes = resolveSubtreeImport(inspection);
    const updatedRoot = appendChildrenToNode(base.root, l4Node.id, newNodes);

    const updatedL4 = updatedRoot.children[0].children[0].children[0].children[0];
    expect(updatedL4.collapsed).toBe(false);
    expect(updatedL4.children).toHaveLength(2);
    expect(updatedL4.children[0].text).toBe('Existing L5');
    expect(updatedL4.children[1].text).toBe('New L5');
    expect(updatedL4.children[1].children[0].text).toBe('New L6');
    expect(getNodeDepth(updatedRoot, updatedL4.children[1].id)).toBe(5);
    expect(getNodeDepth(updatedRoot, updatedL4.children[1].children[0].id)).toBe(6);
  });

  it('handles heading-with-bullets for both pop-up choices and heading-only special case', () => {
    const pastedWithHeading = `Skoda Elroq
- Länge: 4,49 m
  - Kofferraum: 470 l
- Preis: ab 33.900 €`;

    const inspection = inspectSubtreePaste(pastedWithHeading);
    expect(inspection.kind).toBe('heading-with-bullets');
    if (inspection.kind !== 'heading-with-bullets') throw new Error('unexpected kind');

    expect(inspection.headingText).toBe('Skoda Elroq');
    expect(inspection.firstBulletText).toBe('Länge: 4,49 m');

    const wrapped = resolveSubtreeImport(inspection, 'wrap-heading');
    expect(wrapped).toHaveLength(1);
    expect(wrapped[0].text).toBe('Skoda Elroq');
    expect(wrapped[0].children).toHaveLength(2);
    expect(wrapped[0].children[0].children[0].text).toBe('Kofferraum: 470 l');

    const skipped = resolveSubtreeImport(inspection, 'skip-heading');
    expect(skipped).toHaveLength(2);
    expect(skipped[0].text).toBe('Länge: 4,49 m');
    expect(skipped[1].text).toBe('Preis: ab 33.900 €');

    const headingOnly = inspectSubtreePaste('# Nur eine Überschrift');
    expect(headingOnly.kind).toBe('heading-only');
    const singleChild = resolveSubtreeImport(headingOnly);
    expect(singleChild).toHaveLength(1);
    expect(singleChild[0].text).toBe('Nur eine Überschrift');
    expect(singleChild[0].children).toHaveLength(0);
  });
});

describe('Relative Markdown Export & Roundtrip', () => {
  it('exports root and depth-4 subtree as relative root without fold metadata and roundtrips cleanly', () => {
    const md = `Root
- L1
  - L2
    - L3
      - L4 Target
        - Child A
          - Grandchild A1
        - Child B`;

    const parsed = parseMarkdown(md);
    const rootExport = exportSubtreeAsMarkdown(parsed.root);
    expect(rootExport).toBe(md);

    const l4Node = parsed.root.children[0].children[0].children[0].children[0];
    expect(getNodeDepth(parsed.root, l4Node.id)).toBe(4);

    const l4Export = exportSubtreeAsMarkdown(l4Node);
    expect(l4Export).toBe(`L4 Target
- Child A
  - Grandchild A1
- Child B`);

    const roundtripped = parseMarkdown(l4Export);
    expect(roundtripped.root.text).toBe('L4 Target');
    expect(roundtripped.root.children).toHaveLength(2);
    expect(roundtripped.root.children[0].text).toBe('Child A');
    expect(roundtripped.root.children[0].children[0].text).toBe('Grandchild A1');
    expect(roundtripped.root.children[1].text).toBe('Child B');
  });
});

describe('Collapse / Expand State & Preservation', () => {
  it('preserves descendant collapsed states on short toggle and recursively expands on long-press', () => {
    const parsed = parseMarkdown(`Root
- Branch A
  - Leaf A1
    - Deep A1a
  - Leaf A2
    - Deep A2a`);

    let root: TreeNode = parsed.root;
    const branchAId = root.children[0].id;
    const leafA1Id = root.children[0].children[0].id;

    // Open Root, Branch A, and Leaf A1; keep Leaf A2 collapsed
    root = toggleNodeCollapsed(root, root.id);
    root = toggleNodeCollapsed(root, branchAId);
    root = toggleNodeCollapsed(root, leafA1Id);

    expect(root.collapsed).toBe(false);
    expect(root.children[0].collapsed).toBe(false);
    expect(root.children[0].children[0].collapsed).toBe(false);
    expect(root.children[0].children[1].collapsed).toBe(true);

    // Collapse Root with short tap -> only Root's flag flips
    root = toggleNodeCollapsed(root, root.id);
    expect(root.collapsed).toBe(true);
    expect(root.children[0].collapsed).toBe(false);
    expect(root.children[0].children[0].collapsed).toBe(false);
    expect(root.children[0].children[1].collapsed).toBe(true);

    // Re-open Root -> exact previous descendant states are restored
    root = toggleNodeCollapsed(root, root.id);
    expect(root.collapsed).toBe(false);
    expect(root.children[0].collapsed).toBe(false);
    expect(root.children[0].children[0].collapsed).toBe(false);
    expect(root.children[0].children[1].collapsed).toBe(true);

    // Collapse everything, then long-press expand Branch A recursively
    root = collapseAllNodes(root);
    expect(root.collapsed).toBe(true);
    expect(root.children[0].collapsed).toBe(true);

    root = expandSubtreeRecursive(root, branchAId);
    expect(root.children[0].collapsed).toBe(false);
    expect(root.children[0].children[0].collapsed).toBe(false);
    expect(root.children[0].children[0].children[0].collapsed).toBe(false);
    expect(root.children[0].children[1].collapsed).toBe(false);
    expect(root.children[0].children[1].children[0].collapsed).toBe(false);

    // Long-press collapse on Branch A -> recursively collapses entire subtree without remembering state
    root = toggleNodeCollapsed(root, root.id); // open root
    root = collapseSubtreeRecursive(root, branchAId);
    expect(root.collapsed).toBe(false);
    expect(root.children[0].collapsed).toBe(true);
    expect(root.children[0].children[0].collapsed).toBe(true);
    expect(root.children[0].children[0].children[0].collapsed).toBe(true);
    expect(root.children[0].children[1].collapsed).toBe(true);
    expect(root.children[0].children[1].children[0].collapsed).toBe(true);

    // Re-opening Branch A with short tap shows its children collapsed (state was not remembered)
    root = toggleNodeCollapsed(root, branchAId);
    expect(root.children[0].collapsed).toBe(false);
    expect(root.children[0].children[0].collapsed).toBe(true);
    expect(root.children[0].children[1].collapsed).toBe(true);

    // Long-press toggleSubtreeRecursive: collapsed -> expands all levels; open -> collapses all levels
    root = collapseAllNodes(root);
    root = toggleNodeCollapsed(root, root.id); // open root, Branch A is collapsed
    root = toggleSubtreeRecursive(root, branchAId);
    expect(root.children[0].collapsed).toBe(false);
    expect(root.children[0].children[0].collapsed).toBe(false);
    expect(root.children[0].children[0].children[0].collapsed).toBe(false);
    expect(root.children[0].children[1].collapsed).toBe(false);
    expect(root.children[0].children[1].children[0].collapsed).toBe(false);

    root = toggleSubtreeRecursive(root, branchAId);
    expect(root.children[0].collapsed).toBe(true);
    expect(root.children[0].children[0].collapsed).toBe(true);
    expect(root.children[0].children[1].collapsed).toBe(true);
  });

  it('deletes a non-root node and all its descendants while protecting root', () => {
    const parsed = parseMarkdown(`Root
- Branch A
  - Leaf A1
- Branch B`);
    const branchAId = parsed.root.children[0].id;
    const resRoot = deleteNodeById(parsed.root, parsed.root.id);
    expect(resRoot.parentId).toBeNull();
    expect(resRoot.root.children).toHaveLength(2);

    const res = deleteNodeById(parsed.root, branchAId);
    expect(res.parentId).toBe(parsed.root.id);
    expect(res.root.children).toHaveLength(1);
    expect(res.root.children[0].text).toBe('Branch B');

    // Multi-node delete & multi-node markdown export
    const multiMd = exportNodesAsMarkdown(parsed.root.children);
    expect(multiMd).toBe(`- Branch A\n  - Leaf A1\n- Branch B`);
    const afterMultiDelete = deleteNodesByIds(
      parsed.root,
      new Set([parsed.root.children[0].id, parsed.root.children[1].id]),
    );
    expect(afterMultiDelete.children).toHaveLength(0);
  });

  it('moves multiple nodes to a target node and prevents cyclic moves into own descendants', () => {
    const parsed = parseMarkdown(`Root
- A
  - A1
- B
- Target
  - Existing`);
    const a = parsed.root.children[0];
    const a1 = a.children[0];
    const b = parsed.root.children[1];
    const target = parsed.root.children[2];

    // Cyclic move: moving A into A1 should be a no-op
    const cyclic = moveNodesToTarget(parsed.root, new Set([a.id]), a1.id);
    expect(cyclic).toBe(parsed.root);

    // Valid multi-node move: A and B under Target
    const moved = moveNodesToTarget(parsed.root, new Set([a.id, b.id]), target.id);
    expect(moved.children).toHaveLength(1);
    const updatedTarget = moved.children[0];
    expect(updatedTarget.id).toBe(target.id);
    expect(updatedTarget.collapsed).toBe(false);
    expect(updatedTarget.children.map((c) => c.text)).toEqual(['Existing', 'A', 'B']);
    expect(updatedTarget.children[1].children[0].text).toBe('A1');
  });

  it('inserts dragged nodes between two sibling nodes with accurate index adjustment', () => {
    const parsed = parseMarkdown(`Root
- First
- Second
- Third
- Fourth
  - Sub1`);
    const [first, second, third, fourth] = parsed.root.children;
    const sub1 = fourth.children[0];

    // Move Fourth (index 3) between First (0) and Second (1) -> insertIndex = 1
    const movedUp = moveNodesToParentAtIndex(parsed.root, new Set([fourth.id]), parsed.root.id, 1);
    expect(movedUp.children.map((c) => c.text)).toEqual(['First', 'Fourth', 'Second', 'Third']);

    // Move First (index 0) and Second (index 1) between Third (2) and Fourth (3) -> insertIndex = 3
    const movedDown = moveNodesToParentAtIndex(
      parsed.root,
      new Set([first.id, second.id]),
      parsed.root.id,
      3,
    );
    expect(movedDown.children.map((c) => c.text)).toEqual(['Third', 'First', 'Second', 'Fourth']);

    // Cross-parent move: move Sub1 between First (0) and Second (1)
    const crossMove = moveNodesToParentAtIndex(parsed.root, new Set([sub1.id]), parsed.root.id, 1);
    expect(crossMove.children.map((c) => c.text)).toEqual([
      'First',
      'Sub1',
      'Second',
      'Third',
      'Fourth',
    ]);
  });
});

describe('Search, Temporary Expand & Focus Helpers', () => {
  it('finds case-insensitive matches, temporarily expands path, and restores collapsed state on next match', () => {
    const parsed = parseMarkdown(`Root
- Alpha
  - Target One
- Beta
  - Nested
    - Target Two`);

    let root = parsed.root;
    const alpha = root.children[0];
    const beta = root.children[1];
    const nested = beta.children[0];

    const matches = findMatchingNodeIds(root, 'target');
    expect(matches).toHaveLength(2);

    // Jump to match 1 (Target One under Alpha)
    const step1 = expandPathForSearch(root, matches[0]);
    root = step1.root;
    expect(root.collapsed).toBe(false);
    expect(root.children[0].collapsed).toBe(false); // Alpha opened
    expect(root.children[1].collapsed).toBe(true); // Beta still collapsed
    expect(step1.changedCollapsedMap.has(root.id)).toBe(true);
    expect(step1.changedCollapsedMap.has(alpha.id)).toBe(true);

    // Jump to match 2 -> restore step1 first, then expand path to match 2
    root = restoreSearchCollapsed(root, step1.changedCollapsedMap, new Set());
    expect(root.collapsed).toBe(true);
    expect(root.children[0].collapsed).toBe(true);

    const step2 = expandPathForSearch(root, matches[1]);
    root = step2.root;
    expect(root.collapsed).toBe(false);
    expect(root.children[1].collapsed).toBe(false); // Beta opened
    expect(root.children[1].children[0].collapsed).toBe(false); // Nested opened

    // If user manually kept Beta open, restoring step2 skips Beta
    root = restoreSearchCollapsed(root, step2.changedCollapsedMap, new Set([beta.id]));
    expect(root.collapsed).toBe(true);
    expect(root.children[1].collapsed).toBe(false); // Beta stayed open
    expect(root.children[1].children[0].collapsed).toBe(true); // Nested restored
    expect(nested.id).toBe(root.children[1].children[0].id);
  });

  it('supports direct add child, add sibling, rename, expandAll, and focus subtree checks', () => {
    const parsed = parseMarkdown(`Root
- Branch A
  - Child A1
- Branch B`);
    let root = parsed.root;
    const branchA = root.children[0];
    const childA1 = branchA.children[0];

    root = addChildToNode(root, branchA.id, {
      id: 'new-child',
      text: 'Child A2',
      children: [],
      collapsed: true,
    });
    expect(root.children[0].collapsed).toBe(false);
    expect(root.children[0].children.map((c) => c.text)).toEqual(['Child A1', 'Child A2']);

    root = addSiblingAfterNode(root, branchA.id, {
      id: 'new-sib',
      text: 'Branch A-bis',
      children: [],
      collapsed: true,
    });
    expect(root.children.map((c) => c.text)).toEqual(['Branch A', 'Branch A-bis', 'Branch B']);

    root = renameNodeById(root, 'new-child', 'Child A2 Renamed');
    expect(findNodeById(root, 'new-child')?.text).toBe('Child A2 Renamed');

    // Focus subtree check
    const focusedRoot = findNodeById(root, branchA.id)!;
    expect(isNodeOrDescendant(focusedRoot, childA1.id)).toBe(true);
    expect(isNodeOrDescendant(focusedRoot, 'new-sib')).toBe(false);

    const allOpen = expandAllNodes(root);
    expect(allOpen.collapsed).toBe(false);
    expect(allOpen.children[0].collapsed).toBe(false);
  });

  it('inserts nodes above, below, and as child while protecting root from siblings', () => {
    const parsed = parseMarkdown(`Root
- Alpha
- Beta`);
    let root = parsed.root;
    const alpha = root.children[0];

    // Root protection: cannot insert siblings above or below Root
    expect(
      insertNodesAbove(root, root.id, [{ id: 'x', text: 'X', children: [], collapsed: true }]),
    ).toBe(root);
    expect(
      insertNodesBelow(root, root.id, [{ id: 'x', text: 'X', children: [], collapsed: true }]),
    ).toBe(root);

    // Insert multiple clipboard nodes above Alpha
    root = insertNodesAbove(root, alpha.id, [
      { id: 'c1', text: 'Clip 1', children: [], collapsed: true },
      { id: 'c2', text: 'Clip 2', children: [], collapsed: true },
    ]);
    expect(root.children.map((c) => c.text)).toEqual(['Clip 1', 'Clip 2', 'Alpha', 'Beta']);

    // Insert below Alpha
    root = insertNodesBelow(root, alpha.id, [
      { id: 'c3', text: 'Clip 3', children: [], collapsed: true },
    ]);
    expect(root.children.map((c) => c.text)).toEqual([
      'Clip 1',
      'Clip 2',
      'Alpha',
      'Clip 3',
      'Beta',
    ]);

    // Insert as child of Alpha
    root = appendChildrenToNode(root, alpha.id, [
      { id: 'c4', text: 'Clip Child', children: [], collapsed: true },
    ]);
    const updatedAlpha = findNodeById(root, alpha.id)!;
    expect(updatedAlpha.collapsed).toBe(false);
    expect(updatedAlpha.children.map((c) => c.text)).toEqual(['Clip Child']);
  });

  it('computes vertical 2-slot plus-menu layout and hit-tests swipe up/down vs dead-zone', () => {
    const menu = computePlusMenuLayout({
      anchorX: 360,
      anchorY: 400,
      viewportWidth: 390,
      viewportHeight: 844,
    });
    expect(menu.centerX).toBeLessThanOrEqual(390 - 60);
    expect(menu.slots).toHaveLength(2);
    expect(menu.slots[0].id).toBe('above');
    expect(menu.slots[1].id).toBe('below');
    expect(menu.slots[0].y).toBeLessThan(menu.centerY);
    expect(menu.slots[1].y).toBeGreaterThan(menu.centerY);

    // Dead-zone release -> null (keeps menu open for tap)
    expect(hitTestPlusMenuSlot(menu, menu.centerX, menu.centerY + 5)).toBeNull();
    // Swipe up -> above
    expect(hitTestPlusMenuSlot(menu, menu.centerX, menu.centerY - 40)?.id).toBe('above');
    // Swipe down -> below
    expect(hitTestPlusMenuSlot(menu, menu.centerX, menu.centerY + 40)?.id).toBe('below');
  });

  it('scopes focus expand/collapse to focused subtree and enforces fit-to-view left padding', () => {
    const parsed = parseMarkdown(`Root
- FocusBranch
  - Sub 1
    - Deep 1
- OtherBranch
  - Other Sub`);
    let root = parsed.root;
    const focusBranch = root.children[0];

    // Expand only inside FocusBranch; OtherBranch remains collapsed
    root = expandSubtreeRecursive(root, focusBranch.id);
    expect(root.children[0].collapsed).toBe(false);
    expect(root.children[0].children[0].collapsed).toBe(false);
    expect(root.children[1].collapsed).toBe(true);

    // Collapse only inside FocusBranch
    root = collapseSubtreeRecursive(root, focusBranch.id);
    expect(root.children[0].collapsed).toBe(true);
    expect(root.children[0].children[0].collapsed).toBe(true);

    // Fit-to-View padding keeps Root left edge >= 32 px inside viewport
    const layout = computeTreeLayout(root, new Map());
    const cam = computeFitCamera(layout.bounds, 360, 640, 0.25, 1.1, 32);
    const screenLeftX = layout.bounds.minX * cam.scale + cam.panX;
    expect(screenLeftX).toBeGreaterThanOrEqual(32);
  });

  it('switches drag-and-drop between child and parent levels by level edges and top/bottom bounds', () => {
    const parsed = parseMarkdown(`Root
- P1
- P2
  - C1
  - C2
- P3`);
    const root = expandAllNodes(parsed.root);
    const p2 = root.children[1];
    const c1 = p2.children[0];
    const c2 = p2.children[1];
    const dragged = new Set([root.children[0].id]); // P1

    const layout = computeTreeLayout(root, new Map());
    const c1Layout = layout.nodes.find((n) => n.node.id === c1.id)!;
    const c2Layout = layout.nodes.find((n) => n.node.id === c2.id)!;
    const p1Layout = layout.nodes.find((n) => n.node.id === root.children[0].id)!;
    const p2Layout = layout.nodes.find((n) => n.node.id === p2.id)!;

    // 1. Inside child level (right of child left edge, between C1 and C2) -> sorts into P2
    const gapY = (c1Layout.y + c1Layout.height + c2Layout.y) / 2;
    const inChild = findDragBetweenTarget(root, layout.nodes, c1Layout.x + 10, gapY, dragged);
    expect(inChild?.parentId).toBe(p2.id);

    // 2. Left of child level left edge (x < c1Layout.x, still >= p2Layout.x) -> switches to parent level (Root)
    const p1P2GapY = (p1Layout.y + p1Layout.height + p2Layout.y) / 2;
    const leftOfChild = findDragBetweenTarget(root, layout.nodes, c1Layout.x - 10, p1P2GapY, dragged);
    expect(leftOfChild?.parentId).toBe(root.id);

    // 3. Above topmost child (y < c1Layout.y - 16) -> switches to parent level (Root)
    const aboveTopChild = findDragBetweenTarget(
      root,
      layout.nodes,
      c1Layout.x + 10,
      c1Layout.y - 18,
      dragged,
    );
    expect(aboveTopChild?.parentId).toBe(root.id);

    // 4. Below bottommost child (y > c2Layout.y + c2Layout.height + 16) -> switches to parent level (Root)
    const belowBottomChild = findDragBetweenTarget(
      root,
      layout.nodes,
      c1Layout.x + 10,
      c2Layout.y + c2Layout.height + 18,
      dragged,
    );
    expect(belowBottomChild?.parentId).toBe(root.id);
  });

  it('detects upload, download, up-to-date, and conflict states for Google Drive sync', () => {
    const base = 'Root\n- Item A';
    const baseHash = hashMarkdownContent(base);

    expect(
      computeSyncDecision({ localMarkdown: base, remoteMarkdown: null, lastSyncedHash: null }),
    ).toBe('upload');
    expect(
      computeSyncDecision({ localMarkdown: base, remoteMarkdown: base, lastSyncedHash: baseHash }),
    ).toBe('up-to-date');
    expect(
      computeSyncDecision({
        localMarkdown: 'Root\n- Item A\n- Item B',
        remoteMarkdown: base,
        lastSyncedHash: baseHash,
      }),
    ).toBe('upload');
    expect(
      computeSyncDecision({
        localMarkdown: base,
        remoteMarkdown: 'Root\n- Item A\n- Remote B',
        lastSyncedHash: baseHash,
      }),
    ).toBe('download');
    expect(
      computeSyncDecision({
        localMarkdown: 'Root\n- Local B',
        remoteMarkdown: 'Root\n- Remote B',
        lastSyncedHash: baseHash,
      }),
    ).toBe('conflict');
    expect(
      computeSyncDecision({
        localMarkdown: 'Root\n- Local B',
        remoteMarkdown: 'Root\n- Remote B',
        lastSyncedHash: null,
      }),
    ).toBe('conflict');
  });
});
