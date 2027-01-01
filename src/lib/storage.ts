import { parseMarkdown } from './parser';
import type { Mindmap } from './types';

const STORAGE_KEY = 'outleaf.v1.state';
export const GUIDE_MAP_ID = 'outleaf-guide';

export interface PersistedState {
  activeMapId: string | null;
  maps: Mindmap[];
}

const GUIDE_MARKDOWN = `Outleaf – Anleitung
- Navigation & Zoom
  - 1 Finger ziehen: Mindmap verschieben
  - 1 Finger Doppeltippen + hoch/runter ziehen: Ein-Finger-Zoom
  - 2 Finger: Rein- und rauszoomen (Pinch-to-Zoom)
  - Button ⌖: Ansicht zentrieren
- Auf- & Zuklappen
  - Kurzer Klick: Knoten auswählen; erneuter Klick auf ausgewählten Knoten klappt auf oder zu
  - 3× kurzes Tippen: Ast komplett auf- oder zuklappen
  - Zuklappen zentriert den Knoten automatisch
- Auswählen & Verschieben
  - Langer Klick (ohne Ziehen): Mehrfachauswahl derselben Ebene starten
  - Kurzer Klick in gleicher Ebene: Weitere Knoten markieren
  - Kurzer Klick in andere Ebene: Mehrfachauswahl beenden
  - Langer Klick + Ziehen: Markierte Knoten auf Zielknoten verschieben
  - Beim Ziehen über zugeklappten Knoten: Klappt temporär auf
  - Beim Ziehen am Bildschirmrand: Mindmap scrollt automatisch
- Toolbar & Mindmaps
  - 🗑 Löschen · Kopieren · ✂ Ausschneiden · 📋 Einfügen
  - ↩ Rückgängig · ↪ Wiederholen
  - ⋯ am Knoten: Unterknoten anhängen oder kopieren
  - Oben links: Mindmaps verwalten, lokal speichern (💾) & öffnen (📂)
- KI-Recherche-Prompt
  - Tipp: Den nächsten Knoten markieren und oben auf Kopieren tippen (danach direkt in deine KI einfügen)
  - Recherchiere folgendes Thema und liefere das Ergebnis ausschließlich als reines Markdown-Outline ohne Fließtext, ohne Tabellen und ohne sonstige Erklärungen: Zeile 1 ist der kurze Gesamttitel ohne Aufzählungszeichen (kein „- “). Darunter folgt eine Baumstruktur mit „- “ ohne Einrückung für Ebene 1 und exakt 2 Leerzeichen pro weiterer Ebene („  - “ für Ebene 2, „    - “ für Ebene 3 usw.). Halte jeden Knotenpunkt kurz und prägnant. Thema: [HIER THEMA EINFÜGEN]`;

export function createGuideMindmap(): Mindmap {
  const parsed = parseMarkdown(GUIDE_MARKDOWN);
  const now = Date.now();
  return {
    id: GUIDE_MAP_ID,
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

function ensureGuideMindmap(maps: Mindmap[]): Mindmap[] {
  // Remove untouched legacy car sample if present
  const filtered = maps.filter(
    (m) => !(m.title === 'Elektroauto-Vergleich' && m.root.text === 'Elektroauto-Vergleich'),
  );
  const existingIndex = filtered.findIndex((m) => m.id === GUIDE_MAP_ID);
  if (existingIndex !== -1) {
    const existing = filtered[existingIndex];
    const hasPromptBranch = existing.root.children.some((c) => c.text === 'KI-Recherche-Prompt');
    if (hasPromptBranch) {
      return filtered;
    }
    const updated = [...filtered];
    updated[existingIndex] = createGuideMindmap();
    return updated;
  }
  return [...filtered, createGuideMindmap()];
}

export function loadPersistedState(): PersistedState {
  if (typeof localStorage === 'undefined') {
    const guide = createGuideMindmap();
    return { activeMapId: guide.id, maps: [guide] };
  }

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const guide = createGuideMindmap();
      return { activeMapId: guide.id, maps: [guide] };
    }
    const parsed = JSON.parse(raw) as Partial<PersistedState>;
    const rawMaps = Array.isArray(parsed.maps) ? parsed.maps : [];
    const maps = ensureGuideMindmap(rawMaps);
    const activeMapId =
      typeof parsed.activeMapId === 'string' && maps.some((m) => m.id === parsed.activeMapId)
        ? parsed.activeMapId
        : maps[0].id;
    return {
      activeMapId,
      maps,
    };
  } catch {
    const guide = createGuideMindmap();
    return { activeMapId: guide.id, maps: [guide] };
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
