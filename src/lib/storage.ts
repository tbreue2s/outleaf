import { parseMarkdown } from './parser';
import type { Mindmap } from './types';

const STORAGE_KEY = 'outleaf.v1.state';

export interface PersistedState {
  activeMapId: string | null;
  maps: Mindmap[];
}

const DEFAULT_SAMPLE_MARKDOWN = `Elektroauto-Vergleich
- Aktiv
  - Skoda Elroq
    - Länge: 4,49 m
    - Großer Kofferraum
  - VW ID.3
    - Kompakte Außenmaße
- Aussortiert
  - VW e-Golf
    - Kleiner Akku (31,5 kWh)`;

export function createSampleMindmap(): Mindmap {
  const parsed = parseMarkdown(DEFAULT_SAMPLE_MARKDOWN);
  const now = Date.now();
  return {
    id: createMapId(),
    title: parsed.root.text,
    root: parsed.root,
    createdAt: now,
    updatedAt: now,
  };
}

export function createMapId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `map-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function loadPersistedState(): PersistedState {
  if (typeof localStorage === 'undefined') {
    const sample = createSampleMindmap();
    return { activeMapId: sample.id, maps: [sample] };
  }

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const sample = createSampleMindmap();
      return { activeMapId: sample.id, maps: [sample] };
    }
    const parsed = JSON.parse(raw) as Partial<PersistedState>;
    if (!Array.isArray(parsed.maps) || parsed.maps.length === 0) {
      const sample = createSampleMindmap();
      return { activeMapId: sample.id, maps: [sample] };
    }
    const activeMapId =
      typeof parsed.activeMapId === 'string' && parsed.maps.some((m) => m.id === parsed.activeMapId)
        ? parsed.activeMapId
        : parsed.maps[0].id;
    return {
      activeMapId,
      maps: parsed.maps,
    };
  } catch {
    const sample = createSampleMindmap();
    return { activeMapId: sample.id, maps: [sample] };
  }
}

export function savePersistedState(state: PersistedState): void {
  if (typeof localStorage === 'undefined') {
    return;
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors gracefully
  }
}
