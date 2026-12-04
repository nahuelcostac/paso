const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** "4 scenes · 17 steps". A project with no scenes says so instead of showing two zeros. */
export function formatSize(scenes: number, steps: number) {
  if (scenes === 0) return 'No scenes';
  return `${plural(scenes, 'scene', 'scenes')} · ${plural(steps, 'step', 'steps')}`;
}

/** "4 scenes and 17 steps", for sentences. */
export const describeContents = (scenes: number, steps: number) => `${plural(scenes, 'scene', 'scenes')} and ${plural(steps, 'step', 'steps')}`;

/** Lower case without accents, so "cafe" finds "Café". */
export const fold = (text: string) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

/** The service's own message for a project it cannot open, in terms a person can act on. */
export function explainProjectError(message: string) {
  if (/newer than supported version/i.test(message)) {
    return { short: 'Made with a newer version of Paso', long: 'This project was made with a newer version of Paso. Update Paso to open it.' };
  }
  return { short: "Can't be read: damaged files", long: "This project's files aren't valid. Repair them on disk or restore a copy; your other projects keep working." };
}

/** A file's size for a chip: "820 B", "14 KB", "2.4 MB". */
export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / (1024 * 1024);
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

/** "4 steps" for a scene's heading. An empty scene says so. */
export const formatSteps = (count: number) => count === 0 ? 'No steps' : plural(count, 'step', 'steps');

/** When something happened, as the history says it: "today, 14:05", "yesterday, 09:12", "Nov 3". */
export const whenLabel = (iso: string) => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const today = new Date();
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  if (date.toDateString() === today.toDateString()) return `today, ${time}`;
  const yesterday = new Date(today); yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return `yesterday, ${time}`;
  return date.toLocaleDateString('en-US', { day: 'numeric', month: 'short', ...(date.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}) });
};
