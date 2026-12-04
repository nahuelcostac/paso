import { useEffect, useId, useRef, useState } from 'react';
import { FileText, Moon, Presentation, Sun } from 'lucide-react';
import type { ApiClient } from '../lib/api';
import type { Theme } from '../editor/thumbnails';
import { useTheme } from '../editor/use-theme';
import { Dialog } from '../components/Dialog';
import type { ExportFormat, ExportProgress } from './slides';
import '../styles/export.css';

const FORMAT_KEY = 'paso.export-format';
const readFormat = (): ExportFormat => {
  try { return window.localStorage.getItem(FORMAT_KEY) === 'pdf' ? 'pdf' : 'pptx'; } catch { return 'pptx'; }
};
const rememberFormat = (format: ExportFormat) => {
  try { window.localStorage.setItem(FORMAT_KEY, format); } catch { /* It is only a convenience. */ }
};

const FORMATS: Array<{ value: ExportFormat; label: string; detail: string; Icon: typeof FileText }> = [
  { value: 'pptx', label: 'PowerPoint', detail: 'Each step as a picture, its name in the speaker notes', Icon: Presentation },
  { value: 'pdf', label: 'PDF', detail: 'One page per step', Icon: FileText },
];
const THEMES: Array<{ value: Theme; label: string; Icon: typeof Sun }> = [
  { value: 'light', label: 'Light', Icon: Sun },
  { value: 'dark', label: 'Dark', Icon: Moon },
];

type Status = { kind: 'idle' } | { kind: 'saving' } | { kind: 'drawing'; progress: ExportProgress } | { kind: 'writing' } | { kind: 'error'; message: string };

const statusText = (status: Status) => {
  if (status.kind === 'saving') return 'Saving the scene…';
  if (status.kind === 'drawing') return status.progress.done < status.progress.total ? `Drawing step ${status.progress.done + 1} of ${status.progress.total}…` : 'Making the file…';
  if (status.kind === 'writing') return 'Saving the file…';
  return '';
};

/**
 * “Export…” for a scene: a PowerPoint or PDF file with one slide per step, in the scene's order, framed as in
 * Present, in the light or dark theme. The browser downloads it; the desktop app asks where to save it.
 */
export function ExportDialog({ api, projectId, scene, prepare, overPresent = false, onClose }: {
  api: ApiClient; projectId: string; scene: { id: string; name: string };
  /** Saves the scene's local work first. Resolves to why it can't be exported, if it can't. */
  prepare?: () => Promise<string | undefined>;
  /** Shown over the presentation, which sits above the app's dialogs. */
  overPresent?: boolean;
  onClose: () => void;
}) {
  const appTheme = useTheme();
  const [format, setFormat] = useState<ExportFormat>(readFormat);
  const [theme, setTheme] = useState<Theme>(appTheme);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const abort = useRef<AbortController>(undefined);
  const id = useId();
  useEffect(() => () => abort.current?.abort(), []);
  const busy = status.kind === 'saving' || status.kind === 'drawing' || status.kind === 'writing';

  const close = () => { abort.current?.abort(); onClose(); };
  const run = async () => {
    if (busy) return;
    const controller = new AbortController();
    abort.current = controller;
    rememberFormat(format);
    try {
      setStatus({ kind: 'saving' });
      const problem = await prepare?.();
      if (problem) { setStatus({ kind: 'error', message: problem }); return; }
      const [{ exportScene }, { saveExport }] = await Promise.all([import('./slides'), import('./save')]);
      const file = await exportScene({
        api, projectId, sceneId: scene.id, sceneName: scene.name, format, theme, signal: controller.signal,
        onProgress: (progress) => { if (!controller.signal.aborted) setStatus({ kind: 'drawing', progress }); },
      });
      if (controller.signal.aborted) return;
      setStatus({ kind: 'writing' });
      const saved = await saveExport({ ...file, format });
      if (controller.signal.aborted) return;
      if (saved) onClose();
      else setStatus({ kind: 'idle' });
    } catch (error) {
      if (controller.signal.aborted) return;
      console.error('Export failed', error);
      setStatus({ kind: 'error', message: `Couldn't export the scene. ${error instanceof Error && error.message ? error.message : 'Try again.'}` });
    }
  };

  const progress = status.kind === 'drawing' ? status.progress : undefined;
  return (
    <Dialog title={`Export “${scene.name}”`} role="dialog" className="dialog--export" scrimClassName={overPresent ? 'scrim--over-present' : undefined} onClose={close}>
      <p className="dialog__text">One slide per step, in order, framed as in Present.</p>
      <fieldset className="export__group" disabled={busy}>
        <legend className="export__legend">Format</legend>
        <div className="export__formats">
          {FORMATS.map(({ value, label, detail, Icon }) => (
            <label key={value} className="export__format">
              <input type="radio" name={`${id}-format`} value={value} checked={format === value} onChange={() => setFormat(value)} data-autofocus={format === value || undefined} />
              <Icon className="i" aria-hidden="true" />
              <span className="export__format-text"><span className="export__format-name">{label}</span><span className="export__format-detail">{detail}</span></span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="export__group" disabled={busy}>
        <legend className="export__legend">Theme</legend>
        <div className="export__themes">
          {THEMES.map(({ value, label, Icon }) => (
            <label key={value} className="export__theme">
              <input type="radio" name={`${id}-theme`} value={value} checked={theme === value} onChange={() => setTheme(value)} />
              <Icon className="i" aria-hidden="true" />{label}
            </label>
          ))}
        </div>
      </fieldset>
      {busy && (
        <div className="export__status" role="status">
          <span>{statusText(status)}</span>
          <progress className="export__progress" max={progress?.total ?? 1} value={progress ? progress.done : undefined} aria-label="Export progress" />
        </div>
      )}
      {status.kind === 'error' && <p className="dialog__error" role="alert">{status.message}</p>}
      <div className="dialog__actions">
        <button type="button" className="btn btn--soft" onClick={close}>Cancel</button>
        <button type="button" className="btn btn--primary" disabled={busy} onClick={() => void run()}>Export</button>
      </div>
    </Dialog>
  );
}
