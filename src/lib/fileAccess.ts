export interface FileHandleLike {
  name: string;
  createWritable?: () => Promise<{
    write: (data: string) => Promise<void>;
    close: () => Promise<void>;
  }>;
  remove?: () => Promise<void>;
  getFile?: () => Promise<File>;
}

interface PickerWindow {
  showSaveFilePicker?: (opts?: {
    suggestedName?: string;
    types?: Array<{ description?: string; accept: Record<string, string[]> }>;
  }) => Promise<FileHandleLike>;
  showOpenFilePicker?: (opts?: {
    multiple?: boolean;
    types?: Array<{ description?: string; accept: Record<string, string[]> }>;
  }) => Promise<FileHandleLike[]>;
}

export function supportsSavePicker(): boolean {
  return typeof window !== 'undefined' && typeof (window as unknown as PickerWindow).showSaveFilePicker === 'function';
}

export function supportsOpenPicker(): boolean {
  return typeof window !== 'undefined' && typeof (window as unknown as PickerWindow).showOpenFilePicker === 'function';
}

export async function pickSaveFileHandle(suggestedName: string): Promise<FileHandleLike | null> {
  const picker = (window as unknown as PickerWindow).showSaveFilePicker;
  if (typeof picker !== 'function') return null;
  return picker({
    suggestedName,
    types: [
      {
        description: 'Markdown-Datei',
        accept: { 'text/markdown': ['.md', '.markdown', '.txt'] },
      },
    ],
  });
}

export async function pickOpenFileHandle(): Promise<FileHandleLike | null> {
  const picker = (window as unknown as PickerWindow).showOpenFilePicker;
  if (typeof picker !== 'function') return null;
  const handles = await picker({
    multiple: false,
    types: [
      {
        description: 'Markdown-Datei',
        accept: { 'text/markdown': ['.md', '.markdown', '.txt'] },
      },
    ],
  });
  return handles[0] ?? null;
}

export async function writeToFileHandle(handle: FileHandleLike, content: string): Promise<void> {
  if (!handle.createWritable) {
    throw new Error('Schreibzugriff auf diese Datei nicht unterstützt.');
  }
  const writable = await handle.createWritable();
  await writable.write(content);
  await writable.close();
}

export function canRemoveFileHandle(handle: FileHandleLike | undefined): boolean {
  return Boolean(handle && typeof handle.remove === 'function');
}
