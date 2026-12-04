import { nativeFileSaver } from '../lib/desktop';
import type { ExportFormat } from './slides';

/**
 * Hands an exported file to the person: the system's save dialog in the desktop app, a download in the browser.
 * Resolves to false only when the person cancelled the save dialog.
 */
export async function saveExport({ bytes, fileName, mimeType, format }: { bytes: Uint8Array; fileName: string; mimeType: string; format: ExportFormat }): Promise<boolean> {
  const save = nativeFileSaver();
  if (save) return (await save({ name: fileName, kind: format, data: bytes })) !== null;
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mimeType }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  // The download has started from the URL; give it a moment before letting it go.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}
