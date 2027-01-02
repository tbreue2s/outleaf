export interface DriveSyncMeta {
  fileId: string;
  fileName: string;
  lastSyncedHash: string;
  lastSyncedAt: number;
  remoteModifiedTime?: string;
}

export interface DriveFileSummary {
  id: string;
  name: string;
  modifiedTime?: string;
}

export type SyncDecision = 'up-to-date' | 'upload' | 'download' | 'conflict';

const CLIENT_ID_STORAGE_KEY = 'outleaf.gdrive.clientId.v1';
const SYNC_META_STORAGE_KEY = 'outleaf.gdrive.syncMeta.v1';
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';

/**
 * Computes a deterministic content hash (FNV-1a 32-bit hex) for sync comparison.
 */
export function hashMarkdownContent(content: string): string {
  const normalized = content.replace(/\r\n?/g, '\n').trim();
  let hash = 0x811c9dc5;
  for (let i = 0; i < normalized.length; i++) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Three-way sync decision comparing local markdown, remote markdown, and last synced hash.
 */
export function computeSyncDecision(params: {
  localMarkdown: string;
  remoteMarkdown: string | null;
  lastSyncedHash: string | null;
}): SyncDecision {
  const localHash = hashMarkdownContent(params.localMarkdown);

  if (params.remoteMarkdown === null) {
    return 'upload';
  }

  const remoteHash = hashMarkdownContent(params.remoteMarkdown);

  if (localHash === remoteHash) {
    return 'up-to-date';
  }

  if (!params.lastSyncedHash) {
    // Both sides exist with different content and no common baseline -> ask user
    return 'conflict';
  }

  const localChanged = localHash !== params.lastSyncedHash;
  const remoteChanged = remoteHash !== params.lastSyncedHash;

  if (localChanged && !remoteChanged) {
    return 'upload';
  }
  if (!localChanged && remoteChanged) {
    return 'download';
  }
  if (localChanged && remoteChanged) {
    return 'conflict';
  }
  return 'up-to-date';
}

export function toDriveMarkdownFileName(title: string): string {
  const safe = title
    .trim()
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ');
  const base = safe || 'outleaf-mindmap';
  return base.toLowerCase().endsWith('.md') ? base : `${base}.md`;
}

export function loadDriveClientId(): string {
  if (typeof localStorage === 'undefined') return '';
  try {
    return localStorage.getItem(CLIENT_ID_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveDriveClientId(clientId: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const trimmed = clientId.trim();
    if (trimmed) {
      localStorage.setItem(CLIENT_ID_STORAGE_KEY, trimmed);
    } else {
      localStorage.removeItem(CLIENT_ID_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function loadAllDriveSyncMeta(): Record<string, DriveSyncMeta> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(SYNC_META_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, DriveSyncMeta>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveDriveSyncMeta(mapId: string, meta: DriveSyncMeta): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const all = loadAllDriveSyncMeta();
    all[mapId] = meta;
    localStorage.setItem(SYNC_META_STORAGE_KEY, JSON.stringify(all));
  } catch {
    // ignore storage errors
  }
}

export function getDriveSyncMeta(mapId: string): DriveSyncMeta | null {
  const all = loadAllDriveSyncMeta();
  return all[mapId] ?? null;
}

interface GoogleTokenResponse {
  access_token?: string;
  error?: string;
  error_description?: string;
}

interface GoogleAccountsOAuth2 {
  initTokenClient: (config: {
    client_id: string;
    scope: string;
    callback: (response: GoogleTokenResponse) => void;
    error_callback?: (error: { type?: string; message?: string }) => void;
  }) => {
    requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
  };
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: GoogleAccountsOAuth2;
      };
    };
  }
}

let gisLoadPromise: Promise<void> | null = null;

export function loadGisScript(): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('Google Sign-In ist nur im Browser verfügbar.'));
  }
  if (window.google?.accounts?.oauth2) {
    return Promise.resolve();
  }
  if (gisLoadPromise) return gisLoadPromise;

  gisLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${GIS_SCRIPT_URL}"]`);
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener(
        'error',
        () => reject(new Error('Google Identity Services konnte nicht geladen werden.')),
        { once: true },
      );
      return;
    }

    const script = document.createElement('script');
    script.src = GIS_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gisLoadPromise = null;
      reject(new Error('Google Identity Services konnte nicht geladen werden (offline?).'));
    };
    document.head.appendChild(script);
  });

  return gisLoadPromise;
}

export async function requestDriveAccessToken(
  clientId: string,
  prompt: '' | 'consent' = '',
): Promise<string> {
  const trimmed = clientId.trim();
  if (!trimmed) {
    throw new Error('Bitte zuerst eine Google OAuth Client-ID eintragen.');
  }

  await loadGisScript();
  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2) {
    throw new Error('Google OAuth2 ist im Browser nicht verfügbar.');
  }

  return new Promise<string>((resolve, reject) => {
    const tokenClient = oauth2.initTokenClient({
      client_id: trimmed,
      scope: DRIVE_SCOPE,
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(new Error(resp.error_description || resp.error || 'Google-Anmeldung fehlgeschlagen.'));
          return;
        }
        resolve(resp.access_token);
      },
      error_callback: (err) => {
        reject(new Error(err.message || err.type || 'Google-Popup wurde abgebrochen oder blockiert.'));
      },
    });
    tokenClient.requestAccessToken({ prompt });
  });
}

async function driveFetch(url: string, token: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers);
  headers.set('Authorization', `Bearer ${token}`);
  const res = await fetch(url, { ...init, headers });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Google Drive Fehler (${res.status}): ${body || res.statusText}`);
  }
  return res;
}

export async function listDriveMarkdownFiles(token: string): Promise<DriveFileSummary[]> {
  const q = encodeURIComponent("trashed = false and name contains '.md'");
  const fields = encodeURIComponent('files(id, name, modifiedTime)');
  const orderBy = encodeURIComponent('modifiedTime desc');
  const url = `https://www.googleapis.com/drive/v3/files?q=${q}&fields=${fields}&orderBy=${orderBy}&pageSize=50`;
  const res = await driveFetch(url, token);
  const data = (await res.json()) as { files?: DriveFileSummary[] };
  return Array.isArray(data.files) ? data.files : [];
}

export async function findDriveFileByName(
  token: string,
  fileName: string,
): Promise<DriveFileSummary | null> {
  const escaped = fileName.replace(/'/g, "\\'");
  const q = encodeURIComponent(`trashed = false and name = '${escaped}'`);
  const fields = encodeURIComponent('files(id, name, modifiedTime)');
  const url = `https://www.googleapis.com/drive/v3/files?q=${q}&fields=${fields}&pageSize=5`;
  const res = await driveFetch(url, token);
  const data = (await res.json()) as { files?: DriveFileSummary[] };
  return data.files && data.files.length > 0 ? data.files[0] : null;
}

export async function readDriveFileMetaAndContent(
  token: string,
  fileId: string,
): Promise<{ file: DriveFileSummary; content: string } | null> {
  const metaUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name,modifiedTime,trashed`;
  const headers = new Headers({ Authorization: `Bearer ${token}` });
  const metaRes = await fetch(metaUrl, { headers });
  if (metaRes.status === 404) return null;
  if (!metaRes.ok) {
    throw new Error(`Google Drive Metadaten-Fehler (${metaRes.status})`);
  }
  const meta = (await metaRes.json()) as DriveFileSummary & { trashed?: boolean };
  if (meta.trashed) return null;

  const contentUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`;
  const contentRes = await driveFetch(contentUrl, token);
  const content = await contentRes.text();
  return { file: meta, content };
}

function buildMultipartBody(
  metadata: Record<string, unknown>,
  content: string,
  boundary: string,
): string {
  return [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(metadata),
    `--${boundary}`,
    'Content-Type: text/markdown; charset=UTF-8',
    '',
    content,
    `--${boundary}--`,
  ].join('\r\n');
}

export async function createDriveMarkdownFile(
  token: string,
  fileName: string,
  content: string,
): Promise<DriveFileSummary> {
  const boundary = `outleaf_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const body = buildMultipartBody(
    { name: fileName, mimeType: 'text/markdown' },
    content,
    boundary,
  );
  const res = await driveFetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime',
    token,
    {
      method: 'POST',
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    },
  );
  return (await res.json()) as DriveFileSummary;
}

export async function updateDriveMarkdownFile(
  token: string,
  fileId: string,
  fileName: string,
  content: string,
): Promise<DriveFileSummary> {
  const boundary = `outleaf_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const body = buildMultipartBody(
    { name: fileName, mimeType: 'text/markdown' },
    content,
    boundary,
  );
  const res = await driveFetch(
    `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(fileId)}?uploadType=multipart&fields=id,name,modifiedTime`,
    token,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    },
  );
  return (await res.json()) as DriveFileSummary;
}
