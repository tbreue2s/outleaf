// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import App from '../src/App.svelte';

function installDomMocks() {
  if (!globalThis.ResizeObserver) {
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
  if (!Element.prototype.animate) {
    Element.prototype.animate = (() => ({ cancel: () => {} })) as unknown as typeof Element.prototype.animate;
  }
  if (!document.elementsFromPoint) {
    document.elementsFromPoint = () => [];
  }
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: 390,
    bottom: 844,
    width: 390,
    height: 844,
    toJSON: () => ({}),
  });
}

async function flush() {
  await tick();
  await new Promise((r) => setTimeout(r, 0));
  await tick();
}

describe('App UI: + button and ... menu items', () => {
  beforeEach(() => {
    localStorage.clear();
    installDomMocks();
  });

  it('opens create sheet when clicking + on root, parent, and child nodes', async () => {
    const target = document.createElement('div');
    document.body.appendChild(target);
    const app = mount(App, { target });
    await flush();

    // Expand root so level-1 parent nodes become visible
    const expandAllBtn = target.querySelector('button[aria-label="Alle aufklappen"]') as HTMLButtonElement;
    expect(expandAllBtn).toBeTruthy();
    expandAllBtn.click();
    await flush();

    const nodes = Array.from(target.querySelectorAll('.mindmap-node')) as HTMLElement[];
    expect(nodes.length).toBeGreaterThan(2);

    const parentNode = nodes.find((n) => n.classList.contains('has-children') && !n.classList.contains('is-root'));
    const childNode = nodes.find((n) => !n.classList.contains('has-children') && !n.classList.contains('is-root'));
    expect(parentNode).toBeTruthy();
    expect(childNode).toBeTruthy();

    // Select parent node by tapping it
    parentNode!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, button: 0 }));
    parentNode!.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, button: 0 }));
    await flush();

    const parentPlus = parentNode!.querySelector('.corner-action-btn.plus') as HTMLButtonElement;
    expect(parentPlus).toBeTruthy();
    parentPlus.click();
    await flush();

    expect(target.querySelector('#node-edit-title')?.textContent).toBe('Neues Kind');
    (target.querySelector('button[aria-label="Schließen"]') as HTMLButtonElement).click();
    await flush();

    // Select child node and click +
    childNode!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 2, button: 0 }));
    childNode!.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 2, button: 0 }));
    await flush();

    const childPlus = childNode!.querySelector('.corner-action-btn.plus') as HTMLButtonElement;
    expect(childPlus).toBeTruthy();
    childPlus.click();
    await flush();

    expect(target.querySelector('#node-edit-title')?.textContent).toBe('Neues Kind');
    (target.querySelector('button[aria-label="Schließen"]') as HTMLButtonElement).click();
    await flush();

    // Simulate real pointerdown -> pointerup -> trailing ghost click on modal-backdrop
    parentNode!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 3, button: 0 }));
    parentNode!.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 3, button: 0 }));
    await flush();
    const pPlus = parentNode!.querySelector('.corner-action-btn.plus') as HTMLButtonElement;
    pPlus.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 4, button: 0 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 4, button: 0 }));
    await flush();
    const backdrop = target.querySelector('.modal-backdrop') as HTMLElement | null;
    expect(backdrop).toBeTruthy();
    backdrop!.click();
    await flush();
    expect(target.querySelector('#node-edit-title')?.textContent).toBe('Neues Kind');

    unmount(app);
    target.remove();
  });

  it('executes every ... menu item including deleting nodes with and without children', async () => {
    const target = document.createElement('div');
    document.body.appendChild(target);
    const app = mount(App, { target });
    await flush();

    // Expand all nodes
    (target.querySelector('button[aria-label="Alle aufklappen"]') as HTMLButtonElement).click();
    await flush();

    const getNodes = () => Array.from(target.querySelectorAll('.mindmap-node')) as HTMLElement[];
    const initialCount = getNodes().length;
    expect(initialCount).toBeGreaterThan(3);

    const openMenuFor = async (nodeEl: HTMLElement) => {
      if (!nodeEl.classList.contains('is-selected')) {
        nodeEl.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 10, button: 0 }));
        nodeEl.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 10, button: 0 }));
        await flush();
      }
      const moreBtn = nodeEl.querySelector('.corner-action-btn.more') as HTMLButtonElement;
      expect(moreBtn).toBeTruthy();
      moreBtn.click();
      await flush();
      const popover = target.querySelector('.node-popover') as HTMLElement;
      expect(popover).toBeTruthy();
      return popover;
    };

    const clickMenuItem = async (popover: HTMLElement, label: string) => {
      const btn = Array.from(popover.querySelectorAll('.pop-item')).find((el) =>
        el.textContent?.includes(label),
      ) as HTMLButtonElement | undefined;
      expect(btn, `Menu item "${label}" should exist`).toBeTruthy();
      expect(btn!.disabled, `Menu item "${label}" should be enabled`).toBe(false);
      btn!.click();
      await flush();
    };

    // 1. Delete a leaf node (without children) via ... menu
    const leaf = getNodes().find((n) => !n.classList.contains('has-children') && !n.classList.contains('is-root'))!;
    expect(leaf).toBeTruthy();
    const leafId = leaf.dataset.nodeId;
    let pop = await openMenuFor(leaf);
    await clickMenuItem(pop, 'Löschen');
    expect(getNodes().some((n) => n.dataset.nodeId === leafId)).toBe(false);

    // 2. Delete a parent node (with children) via ... menu
    const parent = getNodes().find((n) => n.classList.contains('has-children') && !n.classList.contains('is-root'))!;
    expect(parent).toBeTruthy();
    const parentId = parent.dataset.nodeId;
    const countBeforeParentDelete = getNodes().length;
    pop = await openMenuFor(parent);
    await clickMenuItem(pop, 'Löschen');
    expect(getNodes().some((n) => n.dataset.nodeId === parentId)).toBe(false);
    expect(getNodes().length).toBeLessThan(countBeforeParentDelete - 1);

    // Undo parent delete so we can test all other menu items on it
    (target.querySelector('button[aria-label="Rückgängig"]') as HTMLButtonElement).click();
    await flush();
    const restoredParent = getNodes().find((n) => n.dataset.nodeId === parentId)!;
    expect(restoredParent).toBeTruthy();

    // 3. Kind, Drüber, Drunter, Bearbeiten
    for (const [label, expectedTitle] of [
      ['Kind', 'Neues Kind'],
      ['Drüber', 'Neuer Knoten drüber'],
      ['Drunter', 'Neuer Knoten drunter'],
      ['Bearbeiten', 'Knoten bearbeiten'],
    ] as const) {
      pop = await openMenuFor(restoredParent);
      await clickMenuItem(pop, label);
      expect(target.querySelector('#node-edit-title')?.textContent).toBe(expectedTitle);
      (target.querySelector('button[aria-label="Schließen"]') as HTMLButtonElement).click();
      await flush();
    }

    // 4. Ast zu / Ast auf
    pop = await openMenuFor(restoredParent);
    await clickMenuItem(pop, 'Ast zu');
    pop = await openMenuFor(restoredParent);
    await clickMenuItem(pop, 'Ast auf');

    // 5. Fokus & Beenden
    pop = await openMenuFor(restoredParent);
    await clickMenuItem(pop, 'Fokus');
    expect(target.querySelector('.focus-banner')).toBeTruthy();
    (target.querySelector('.focus-exit-btn') as HTMLButtonElement).click();
    await flush();

    // 6. Kopieren, Einfügen, Auswählen, and automatic Markdown parsing in create modal
    const targetNode = getNodes().find((n) => n.dataset.nodeId === parentId)!;
    pop = await openMenuFor(targetNode);
    await clickMenuItem(pop, 'Kopieren (Markdown)');

    pop = await openMenuFor(targetNode);
    await clickMenuItem(pop, 'Einfügen (Markdown)');

    pop = await openMenuFor(targetNode);
    expect(
      Array.from(pop.querySelectorAll('.pop-item')).some((el) =>
        el.textContent?.includes('Markdown-Dialog'),
      ),
    ).toBe(false);
    await clickMenuItem(pop, 'Auswählen');
    expect(target.querySelector('.bottom-context-bar')).toBeTruthy();

    // Exit multi-select and test pasting Markdown directly in the create sheet
    (target.querySelector('.bottom-context-bar .ctx-btn.primary') as HTMLButtonElement).click();
    await flush();

    const refreshedParent = getNodes().find((n) => n.dataset.nodeId === parentId)!;
    pop = await openMenuFor(refreshedParent);
    await clickMenuItem(pop, 'Kind');
    const textarea = target.querySelector('.node-textarea') as HTMLTextAreaElement;
    expect(textarea).toBeTruthy();
    textarea.value = 'Geparster Hauptpunkt\n- Unterpunkt A\n  - Detail A1';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();
    const countBeforeMdInsert = getNodes().length;
    (target.querySelector('.modal-actions button[type="submit"]') as HTMLButtonElement).click();
    await flush();
    expect(getNodes().length).toBe(countBeforeMdInsert + 3);

    unmount(app);
    target.remove();
  });

  it('starts multi-select on long-press without drag and allows dragging all selected nodes afterwards', async () => {
    const target = document.createElement('div');
    document.body.appendChild(target);
    const app = mount(App, { target });
    await flush();

    (target.querySelector('button[aria-label="Alle aufklappen"]') as HTMLButtonElement).click();
    await flush();

    const getNodes = () => Array.from(target.querySelectorAll('.mindmap-node')) as HTMLElement[];
    const level1Parents = getNodes().filter(
      (n) => n.classList.contains('depth-1') && !n.classList.contains('is-root'),
    );
    expect(level1Parents.length).toBeGreaterThanOrEqual(2);

    const first = level1Parents[0];
    const second = level1Parents[1];

    // Long-press on first node without dragging -> starts multi-select
    first.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 30, clientX: 100, clientY: 100, button: 0 }));
    await new Promise((r) => setTimeout(r, 420));
    first.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 30, clientX: 100, clientY: 100 }));
    await flush();

    expect(target.querySelector('.bottom-context-bar')).toBeTruthy();
    expect(target.querySelector('.multi-chip')?.textContent).toContain('1 gewählt');

    // Short-tap second node -> adds to multi-select
    second.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 31, clientX: 100, clientY: 200, button: 0 }));
    second.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 31, clientX: 100, clientY: 200 }));
    await flush();
    expect(target.querySelector('.multi-chip')?.textContent).toContain('2 gewählt');

    // Long-press + drag in multi-select mode arms dragging all 2 selected nodes
    first.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 32, clientX: 100, clientY: 100, button: 0 }));
    await new Promise((r) => setTimeout(r, 420));
    first.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 32, clientX: 140, clientY: 130 }));
    await flush();
    expect(target.querySelector('.drag-ghost')?.textContent).toContain('2 Knoten verschieben');

    first.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 32, clientX: 140, clientY: 130 }));
    await flush();

    unmount(app);
    target.remove();
  });
});
