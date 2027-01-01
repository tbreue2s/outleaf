export type PlusMenuSlotId = 'above' | 'below';

export interface PlusMenuSlot {
  id: PlusMenuSlotId;
  icon: string;
  label: string;
  x: number;
  y: number;
}

export interface PlusMenuLayout {
  centerX: number;
  centerY: number;
  slots: PlusMenuSlot[];
}

export function computePlusMenuLayout(params: {
  anchorX: number;
  anchorY: number;
  viewportWidth: number;
  viewportHeight: number;
  offsetY?: number;
  edgeMargin?: number;
  topInset?: number;
  bottomInset?: number;
}): PlusMenuLayout {
  const offsetY = params.offsetY ?? 62;
  const edgeMargin = params.edgeMargin ?? 60;
  const topInset = params.topInset ?? 68;
  const bottomInset = params.bottomInset ?? 36;

  const centerX = Math.min(
    Math.max(params.anchorX, edgeMargin),
    Math.max(edgeMargin, params.viewportWidth - edgeMargin),
  );

  const minCenterY = topInset + offsetY + 24;
  const maxCenterY = params.viewportHeight - bottomInset - offsetY - 24;
  const centerY =
    minCenterY <= maxCenterY
      ? Math.min(Math.max(params.anchorY, minCenterY), maxCenterY)
      : (topInset + params.viewportHeight - bottomInset) / 2;

  return {
    centerX,
    centerY,
    slots: [
      { id: 'above', icon: '↑', label: 'Drüber', x: centerX, y: centerY - offsetY },
      { id: 'below', icon: '↓', label: 'Drunter', x: centerX, y: centerY + offsetY },
    ],
  };
}

export function hitTestPlusMenuSlot(
  layout: PlusMenuLayout,
  clientX: number,
  clientY: number,
  deadZoneY = 20,
): PlusMenuSlot | null {
  const dy = clientY - layout.centerY;
  if (Math.abs(dy) < deadZoneY) {
    return null;
  }
  return dy < 0 ? layout.slots[0] : layout.slots[1];
}
