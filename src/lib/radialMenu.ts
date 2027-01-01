export type RadialSlotId = 'above' | 'move' | 'child' | 'below';

export interface RadialSlot {
  id: RadialSlotId;
  icon: string;
  label: string;
  x: number;
  y: number;
  angleRad: number;
  enabled: boolean;
}

export interface RadialMenuLayout {
  centerX: number;
  centerY: number;
  side: 'left' | 'right';
  radius: number;
  slots: RadialSlot[];
}

export function computeRadialMenuLayout(params: {
  anchorX: number;
  anchorY: number;
  viewportWidth: number;
  viewportHeight: number;
  isRoot: boolean;
  radius?: number;
  edgeMargin?: number;
  topInset?: number;
  bottomInset?: number;
}): RadialMenuLayout {
  const radius = params.radius ?? 88;
  const edgeMargin = params.edgeMargin ?? 28;
  const topInset = params.topInset ?? 68;
  const bottomInset = params.bottomInset ?? 78;
  const slotHalfW = 58;
  const slotHalfH = 24;

  // Prefer left semicircle; mirror horizontally to right if left has insufficient room
  const needsMirrorRight = params.anchorX - radius - slotHalfW < edgeMargin;
  const side: 'left' | 'right' = needsMirrorRight ? 'right' : 'left';

  // Clamp center horizontally so all slots stay at least edgeMargin away from both edges
  const minCenterX =
    side === 'left' ? edgeMargin + radius + slotHalfW : edgeMargin + slotHalfW;
  const maxCenterX =
    side === 'left'
      ? params.viewportWidth - edgeMargin - slotHalfW
      : params.viewportWidth - edgeMargin - radius - slotHalfW;

  const centerX = Math.min(
    Math.max(params.anchorX, Math.min(minCenterX, maxCenterX)),
    Math.max(minCenterX, maxCenterX),
  );

  // Clamp center vertically between topInset and viewportHeight - bottomInset
  const minCenterY = topInset + radius + slotHalfH;
  const maxCenterY = params.viewportHeight - bottomInset - radius - slotHalfH;
  const centerY =
    minCenterY <= maxCenterY
      ? Math.min(Math.max(params.anchorY, minCenterY), maxCenterY)
      : (topInset + params.viewportHeight - bottomInset) / 2;

  // Angles: N (-90°), NW (-145°) / NE (-35°), SW (+145°) / SE (+35°), S (+90°)
  const deg = (d: number) => (d * Math.PI) / 180;
  const angles: Record<RadialSlotId, number> =
    side === 'left'
      ? {
          above: deg(-90),
          move: deg(-145),
          child: deg(145),
          below: deg(90),
        }
      : {
          above: deg(-90),
          move: deg(-35),
          child: deg(35),
          below: deg(90),
        };

  const defs: Array<{ id: RadialSlotId; icon: string; label: string; enabled: boolean }> = [
    { id: 'above', icon: '↑', label: 'Drüber', enabled: !params.isRoot },
    { id: 'move', icon: '⇄', label: 'Verschieben', enabled: !params.isRoot },
    { id: 'child', icon: '↳', label: 'Kind', enabled: true },
    { id: 'below', icon: '↓', label: 'Drunter', enabled: !params.isRoot },
  ];

  const slots: RadialSlot[] = defs.map((d) => {
    const a = angles[d.id];
    return {
      ...d,
      angleRad: a,
      x: centerX + Math.cos(a) * radius,
      y: centerY + Math.sin(a) * radius,
    };
  });

  return { centerX, centerY, side, radius, slots };
}

export function hitTestRadialSlot(
  layout: RadialMenuLayout,
  clientX: number,
  clientY: number,
  deadZoneRadius = 24,
): RadialSlot | null {
  const dx = clientX - layout.centerX;
  const dy = clientY - layout.centerY;
  if (Math.hypot(dx, dy) < deadZoneRadius) {
    return null;
  }

  let best: RadialSlot | null = null;
  let bestDist = Infinity;
  for (const slot of layout.slots) {
    if (!slot.enabled) continue;
    const d = Math.hypot(clientX - slot.x, clientY - slot.y);
    if (d < bestDist && d <= 68) {
      bestDist = d;
      best = slot;
    }
  }
  return best;
}

export function isCreateRadialSlot(slotId: RadialSlotId): boolean {
  return slotId === 'above' || slotId === 'below' || slotId === 'child';
}
