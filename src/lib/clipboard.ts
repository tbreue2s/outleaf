function execCommandCopy(text: string): boolean {
  if (typeof document === 'undefined') {
    return false;
  }

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.inputMode = 'none';
  textarea.style.position = 'fixed';
  textarea.style.top = '0';
  textarea.style.left = '0';
  textarea.style.width = '2em';
  textarea.style.height = '2em';
  textarea.style.padding = '0';
  textarea.style.border = 'none';
  textarea.style.outline = 'none';
  textarea.style.boxShadow = 'none';
  textarea.style.background = 'transparent';
  textarea.style.opacity = '0.01';
  textarea.style.fontSize = '16px';
  document.body.appendChild(textarea);

  const selection = document.getSelection();
  const prevRange = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;

  textarea.focus({ preventScroll: true });
  textarea.select();
  textarea.setSelectionRange(0, textarea.value.length);

  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }

  document.body.removeChild(textarea);
  if (prevRange && selection) {
    selection.removeAllRanges();
    selection.addRange(prevRange);
  }
  return ok;
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  let writePromise: Promise<void> | null = null;
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      writePromise = navigator.clipboard.writeText(text);
    } catch {
      writePromise = null;
    }
  }

  // Execute execCommand synchronously while user gesture activation is still valid
  const syncOk = execCommandCopy(text);

  if (writePromise) {
    try {
      return await Promise.race([
        writePromise.then(() => true),
        new Promise<boolean>((resolve) => setTimeout(() => resolve(syncOk), 400)),
      ]);
    } catch {
      return syncOk;
    }
  }

  return syncOk;
}

export async function readTextFromClipboard(): Promise<string | null> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
    try {
      return await Promise.race([
        navigator.clipboard.readText(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 800)),
      ]);
    } catch {
      return null;
    }
  }
  return null;
}
