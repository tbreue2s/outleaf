<script lang="ts">
  import { untrack } from 'svelte';
  import {
    computeSyncDecision,
    createDriveMarkdownFile,
    findDriveFileByName,
    getDriveSyncMeta,
    hashMarkdownContent,
    listDriveMarkdownFiles,
    loadDriveClientId,
    readDriveFileMetaAndContent,
    requestDriveAccessToken,
    saveDriveClientId,
    saveDriveSyncMeta,
    toDriveMarkdownFileName,
    updateDriveMarkdownFile,
    type DriveFileSummary,
    type DriveSyncMeta,
  } from '../lib/gdrive';
  import { exportSubtreeAsMarkdown, parseMarkdown } from '../lib/parser';
  import { countAllNodes } from '../lib/tree';
  import type { Mindmap, ParseResult } from '../lib/types';

  interface Props {
    activeMap: Mindmap | null;
    accessToken: string | null;
    onTokenChange: (token: string | null) => void;
    onClose: () => void;
    onApplyRemoteToActiveMap: (parsed: ParseResult, title: string) => void;
    onImportDriveMap: (parsed: ParseResult, file: DriveFileSummary, contentHash: string) => void;
  }

  let {
    activeMap,
    accessToken,
    onTokenChange,
    onClose,
    onApplyRemoteToActiveMap,
    onImportDriveMap,
  }: Props = $props();

  let clientId = $state(untrack(() => loadDriveClientId()));
  let showSetup = $state(untrack(() => !loadDriveClientId()));
  let busy = $state(false);
  let statusMessage = $state('');
  let errorMessage = $state('');
  let syncMeta = $state<DriveSyncMeta | null>(
    untrack(() => (activeMap ? getDriveSyncMeta(activeMap.id) : null)),
  );
  let driveFiles = $state<DriveFileSummary[]>([]);

  interface ConflictState {
    fileId: string;
    fileName: string;
    localMarkdown: string;
    localNodeCount: number;
    localUpdatedAt: number;
    remoteMarkdown: string;
    remoteParsed: ParseResult;
    remoteModifiedTime?: string;
  }

  let conflict = $state<ConflictState | null>(null);

  const originHint = $derived(
    typeof window !== 'undefined' ? window.location.origin : 'https://tbreue2s.github.io',
  );

  function formatDateTime(value: number | string | undefined): string {
    if (!value) return 'unbekannt';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return 'unbekannt';
    return d.toLocaleString('de-DE', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  async function ensureToken(): Promise<string> {
    saveDriveClientId(clientId);
    if (accessToken) return accessToken;
    const token = await requestDriveAccessToken(clientId, '');
    onTokenChange(token);
    return token;
  }

  async function handleSyncActiveMap() {
    if (!activeMap) return;
    busy = true;
    errorMessage = '';
    statusMessage = '';
    conflict = null;

    try {
      const token = await ensureToken();
      const localMarkdown = exportSubtreeAsMarkdown(activeMap.root);
      const localHash = hashMarkdownContent(localMarkdown);
      const meta = getDriveSyncMeta(activeMap.id);
      const targetName = meta?.fileName || toDriveMarkdownFileName(activeMap.title);

      let remoteData: { file: DriveFileSummary; content: string } | null = null;
      if (meta?.fileId) {
        remoteData = await readDriveFileMetaAndContent(token, meta.fileId);
      }
      if (!remoteData) {
        const found = await findDriveFileByName(token, targetName);
        if (found) {
          remoteData = await readDriveFileMetaAndContent(token, found.id);
        }
      }

      const decision = computeSyncDecision({
        localMarkdown,
        remoteMarkdown: remoteData ? remoteData.content : null,
        lastSyncedHash: meta?.lastSyncedHash ?? null,
      });

      if (decision === 'up-to-date' && remoteData) {
        const nextMeta: DriveSyncMeta = {
          fileId: remoteData.file.id,
          fileName: remoteData.file.name,
          lastSyncedHash: localHash,
          lastSyncedAt: Date.now(),
          remoteModifiedTime: remoteData.file.modifiedTime,
        };
        saveDriveSyncMeta(activeMap.id, nextMeta);
        syncMeta = nextMeta;
        statusMessage = `Bereits aktuell mit „${remoteData.file.name}“.`;
        return;
      }

      if (decision === 'upload') {
        const savedFile = remoteData
          ? await updateDriveMarkdownFile(token, remoteData.file.id, targetName, localMarkdown)
          : await createDriveMarkdownFile(token, targetName, localMarkdown);
        const nextMeta: DriveSyncMeta = {
          fileId: savedFile.id,
          fileName: savedFile.name,
          lastSyncedHash: localHash,
          lastSyncedAt: Date.now(),
          remoteModifiedTime: savedFile.modifiedTime,
        };
        saveDriveSyncMeta(activeMap.id, nextMeta);
        syncMeta = nextMeta;
        statusMessage = remoteData
          ? `Lokale Änderungen nach Google Drive („${savedFile.name}“) hochgeladen.`
          : `Neue Datei „${savedFile.name}“ auf Google Drive erstellt.`;
        return;
      }

      if (decision === 'download' && remoteData) {
        const parsed = parseMarkdown(
          remoteData.content,
          remoteData.file.name.replace(/\.md$/i, ''),
        );
        const remoteHash = hashMarkdownContent(remoteData.content);
        const nextMeta: DriveSyncMeta = {
          fileId: remoteData.file.id,
          fileName: remoteData.file.name,
          lastSyncedHash: remoteHash,
          lastSyncedAt: Date.now(),
          remoteModifiedTime: remoteData.file.modifiedTime,
        };
        saveDriveSyncMeta(activeMap.id, nextMeta);
        syncMeta = nextMeta;
        onApplyRemoteToActiveMap(parsed, remoteData.file.name.replace(/\.md$/i, ''));
        statusMessage = `Änderungen von Google Drive („${remoteData.file.name}“) übernommen.`;
        return;
      }

      if (decision === 'conflict' && remoteData) {
        const remoteParsed = parseMarkdown(
          remoteData.content,
          remoteData.file.name.replace(/\.md$/i, ''),
        );
        conflict = {
          fileId: remoteData.file.id,
          fileName: remoteData.file.name,
          localMarkdown,
          localNodeCount: countAllNodes(activeMap.root),
          localUpdatedAt: activeMap.updatedAt,
          remoteMarkdown: remoteData.content,
          remoteParsed,
          remoteModifiedTime: remoteData.file.modifiedTime,
        };
      }
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : 'Synchronisation fehlgeschlagen.';
    } finally {
      busy = false;
    }
  }

  async function resolveConflictKeepLocal() {
    if (!activeMap || !conflict) return;
    busy = true;
    errorMessage = '';
    try {
      const token = await ensureToken();
      const savedFile = await updateDriveMarkdownFile(
        token,
        conflict.fileId,
        conflict.fileName,
        conflict.localMarkdown,
      );
      const localHash = hashMarkdownContent(conflict.localMarkdown);
      const nextMeta: DriveSyncMeta = {
        fileId: savedFile.id,
        fileName: savedFile.name,
        lastSyncedHash: localHash,
        lastSyncedAt: Date.now(),
        remoteModifiedTime: savedFile.modifiedTime,
      };
      saveDriveSyncMeta(activeMap.id, nextMeta);
      syncMeta = nextMeta;
      statusMessage = `Konflikt gelöst: Lokale Version auf Google Drive („${savedFile.name}“) gespeichert.`;
      conflict = null;
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : 'Hochladen fehlgeschlagen.';
    } finally {
      busy = false;
    }
  }

  async function resolveConflictKeepRemote() {
    if (!activeMap || !conflict) return;
    const remoteHash = hashMarkdownContent(conflict.remoteMarkdown);
    const nextMeta: DriveSyncMeta = {
      fileId: conflict.fileId,
      fileName: conflict.fileName,
      lastSyncedHash: remoteHash,
      lastSyncedAt: Date.now(),
      remoteModifiedTime: conflict.remoteModifiedTime,
    };
    saveDriveSyncMeta(activeMap.id, nextMeta);
    syncMeta = nextMeta;
    onApplyRemoteToActiveMap(conflict.remoteParsed, conflict.fileName.replace(/\.md$/i, ''));
    statusMessage = `Konflikt gelöst: Google Drive-Version („${conflict.fileName}“) lokal übernommen.`;
    conflict = null;
  }

  async function handleLoadDriveList() {
    busy = true;
    errorMessage = '';
    try {
      const token = await ensureToken();
      driveFiles = await listDriveMarkdownFiles(token);
      if (driveFiles.length === 0) {
        statusMessage = 'Keine .md-Dateien von Outleaf auf Google Drive gefunden.';
      }
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : 'Drive-Dateien konnten nicht geladen werden.';
    } finally {
      busy = false;
    }
  }

  async function handleOpenFromDrive(file: DriveFileSummary) {
    busy = true;
    errorMessage = '';
    try {
      const token = await ensureToken();
      const loaded = await readDriveFileMetaAndContent(token, file.id);
      if (!loaded) {
        errorMessage = 'Datei wurde auf Google Drive nicht mehr gefunden.';
        return;
      }
      const parsed = parseMarkdown(loaded.content, loaded.file.name.replace(/\.md$/i, ''));
      const hash = hashMarkdownContent(loaded.content);
      onImportDriveMap(parsed, loaded.file, hash);
      onClose();
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : 'Datei konnte nicht geöffnet werden.';
    } finally {
      busy = false;
    }
  }
</script>

<div class="modal-backdrop" role="presentation" onclick={onClose}>
  <div
    class="modal-card"
    role="dialog"
    aria-modal="true"
    aria-labelledby="drive-sync-title"
    tabindex="-1"
    onclick={(e) => e.stopPropagation()}
    onkeydown={(e) => e.key === 'Escape' && onClose()}
  >
    <div class="modal-header">
      <h2 id="drive-sync-title">☁️ Google Drive Sync</h2>
      <button type="button" class="icon-close-btn" aria-label="Schließen" onclick={onClose}>
        ✕
      </button>
    </div>

    <div class="modal-body">
      <div class="setup-toggle-row">
        <span class="conn-badge" class:connected={Boolean(accessToken)}>
          {accessToken ? '● Verbunden mit Google' : '○ Nicht angemeldet'}
        </span>
        <button
          type="button"
          class="link-btn"
          onclick={() => (showSetup = !showSetup)}
        >
          {showSetup ? 'OAuth-Setup ausblenden' : 'OAuth-Client-ID'}
        </button>
      </div>

      {#if showSetup}
        <div class="setup-box">
          <label class="field-label" for="gdrive-client-id">Google OAuth Client-ID</label>
          <input
            id="gdrive-client-id"
            type="text"
            class="text-input"
            placeholder="1234567890-abc.apps.googleusercontent.com"
            bind:value={clientId}
            onblur={() => saveDriveClientId(clientId)}
          />
          <p class="setup-hint">
            Für den direkten Browser-Zugriff auf Google Drive (Scope <code>drive.file</code>) wird
            eine Web-Client-ID aus der Google Cloud Console benötigt. Autorisierter JS-Ursprung:
            <code>{originHint}</code>
          </p>
        </div>
      {/if}

      {#if activeMap}
        <div class="sync-card">
          <div class="sync-card-title">{activeMap.title}</div>
          <div class="sync-card-meta">
            {#if syncMeta}
              Datei: <strong>{syncMeta.fileName}</strong> · Zuletzt synchronisiert:{' '}
              {formatDateTime(syncMeta.lastSyncedAt)}
            {:else}
              Noch nicht mit Google Drive verknüpft ({toDriveMarkdownFileName(activeMap.title)})
            {/if}
          </div>

          {#if !conflict}
            <button
              type="button"
              class="btn-primary sync-main-btn"
              disabled={busy}
              onclick={() => void handleSyncActiveMap()}
            >
              {busy ? 'Synchronisiere…' : '🔄 Jetzt mit Google Drive synchronisieren'}
            </button>
          {/if}
        </div>
      {/if}

      {#if conflict}
        <div class="conflict-box" role="alert">
          <div class="conflict-title">⚠️ Synchronisationskonflikt</div>
          <p class="conflict-desc">
            Sowohl die lokale Mindmap als auch <strong>{conflict.fileName}</strong> auf Google Drive
            wurden geändert. Welche Version soll behalten werden?
          </p>
          <div class="conflict-compare">
            <div class="compare-item">
              <span class="compare-label">Lokal</span>
              <span class="compare-val">{conflict.localNodeCount} Knoten</span>
              <span class="compare-time">{formatDateTime(conflict.localUpdatedAt)}</span>
            </div>
            <div class="compare-item">
              <span class="compare-label">Google Drive</span>
              <span class="compare-val">{conflict.remoteParsed.nodeCount} Knoten</span>
              <span class="compare-time">{formatDateTime(conflict.remoteModifiedTime)}</span>
            </div>
          </div>
          <div class="conflict-actions">
            <button
              type="button"
              class="btn-primary"
              disabled={busy}
              onclick={() => void resolveConflictKeepLocal()}
            >
              Lokale Version behalten
            </button>
            <button
              type="button"
              class="btn-secondary"
              disabled={busy}
              onclick={() => void resolveConflictKeepRemote()}
            >
              Google Drive-Version behalten
            </button>
            <button
              type="button"
              class="btn-secondary"
              disabled={busy}
              onclick={() => (conflict = null)}
            >
              Abbrechen
            </button>
          </div>
        </div>
      {/if}

      {#if statusMessage}
        <div class="status-banner">{statusMessage}</div>
      {/if}

      {#if errorMessage}
        <div class="error-banner">{errorMessage}</div>
      {/if}

      <div class="drive-list-section">
        <button
          type="button"
          class="btn-secondary"
          disabled={busy}
          onclick={() => void handleLoadDriveList()}
        >
          📂 Drive-Dateien (.md) laden
        </button>

        {#if driveFiles.length > 0}
          <div class="drive-file-list">
            {#each driveFiles as file (file.id)}
              <button
                type="button"
                class="drive-file-item"
                disabled={busy}
                onclick={() => void handleOpenFromDrive(file)}
              >
                <span class="drive-file-name">{file.name}</span>
                <span class="drive-file-time">{formatDateTime(file.modifiedTime)}</span>
              </button>
            {/each}
          </div>
        {/if}
      </div>
    </div>
  </div>
</div>

<style>
  .setup-toggle-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .conn-badge {
    font-size: 12px;
    font-weight: 700;
    color: #64748b;
  }

  .conn-badge.connected {
    color: #0f766e;
  }

  .link-btn {
    border: none;
    background: transparent;
    color: #0f766e;
    font-size: 12px;
    font-weight: 700;
    cursor: pointer;
    padding: 4px 6px;
  }

  .setup-box {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 10px 12px;
    border-radius: 12px;
    background: #f8fafc;
    border: 1px solid #e2e8f0;
  }

  .field-label {
    font-size: 12px;
    font-weight: 700;
    color: #334155;
  }

  .setup-hint {
    margin: 0;
    font-size: 12px;
    color: #64748b;
    line-height: 1.4;
  }

  .setup-hint code {
    background: #e2e8f0;
    padding: 1px 4px;
    border-radius: 4px;
    font-size: 11px;
  }

  .sync-card {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px;
    border-radius: 12px;
    background: #f8fafc;
    border: 1.5px solid #e2e8f0;
  }

  .sync-card-title {
    font-size: 15px;
    font-weight: 700;
    color: #0f172a;
  }

  .sync-card-meta {
    font-size: 12px;
    color: #475569;
  }

  .sync-main-btn {
    width: 100%;
    min-height: 46px;
  }

  .conflict-box {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px;
    border-radius: 12px;
    background: #fffbeb;
    border: 2px solid #f59e0b;
  }

  .conflict-title {
    font-size: 15px;
    font-weight: 800;
    color: #92400e;
  }

  .conflict-desc {
    margin: 0;
    font-size: 13px;
    color: #78350f;
    line-height: 1.4;
  }

  .conflict-compare {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }

  .compare-item {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 8px 10px;
    border-radius: 10px;
    background: #ffffff;
    border: 1px solid #fde68a;
  }

  .compare-label {
    font-size: 11px;
    font-weight: 700;
    color: #92400e;
    text-transform: uppercase;
  }

  .compare-val {
    font-size: 14px;
    font-weight: 700;
    color: #0f172a;
  }

  .compare-time {
    font-size: 11px;
    color: #64748b;
  }

  .conflict-actions {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .status-banner {
    padding: 8px 12px;
    border-radius: 10px;
    background: #f0fdfa;
    border: 1px solid #99f6e4;
    color: #0f766e;
    font-size: 13px;
    font-weight: 600;
  }

  .error-banner {
    padding: 8px 12px;
    border-radius: 10px;
    background: #fef2f2;
    border: 1px solid #fecaca;
    color: #b91c1c;
    font-size: 13px;
    font-weight: 600;
  }

  .drive-list-section {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-top: 4px;
    border-top: 1px solid #e2e8f0;
  }

  .drive-file-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
    max-height: 180px;
    overflow-y: auto;
  }

  .drive-file-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 44px;
    padding: 8px 12px;
    border: 1px solid #e2e8f0;
    border-radius: 10px;
    background: #ffffff;
    color: #0f172a;
    text-align: left;
    cursor: pointer;
  }

  .drive-file-name {
    font-size: 13px;
    font-weight: 700;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .drive-file-time {
    font-size: 11px;
    color: #64748b;
    flex-shrink: 0;
  }
</style>
