import { useEffect, useRef } from 'react';
import { FolderInput, FolderOpen, Pencil, Trash2 } from 'lucide-react';
import { Popover } from './Popover';
import { ExportItem } from './SceneList';

type Props = {
  anchor: HTMLElement; name: string; onRename: () => void; onDelete: () => void; onClose: () => void;
  /** “Open folder”, for a project. A loose diagram has no folder of its own. */
  onReveal?: () => void;
  /** “Move to project…”, for a loose diagram. */
  onMove?: () => void;
  /** “Export…”, for a loose diagram, with its number of steps. */
  onExport?: () => void;
  steps?: number;
};

export function RowMenu({ anchor, name, onRename, onReveal, onMove, onExport, steps = 0, onDelete, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const items = () => [...(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
  useEffect(() => { items()[0]?.focus(); }, []);
  const move = (delta: number | 'first' | 'last') => {
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const next = delta === 'first' ? 0 : delta === 'last' ? all.length - 1 : (at + delta + all.length) % all.length;
    all[next]?.focus();
  };
  return (
    <Popover
      anchor={anchor}
      onClose={onClose}
      align="end"
      role="menu"
      label={`Actions for ${name}`}
      className="menu"
      onKeyDown={(event) => {
        const keys: Record<string, number | 'first' | 'last'> = { ArrowDown: 1, ArrowUp: -1, Home: 'first', End: 'last' };
        if (event.key in keys) { event.preventDefault(); move(keys[event.key]); }
      }}
    >
      <div ref={ref}>
        <button type="button" role="menuitem" onClick={() => { onClose(); onRename(); }}><Pencil className="i" aria-hidden="true" />Rename</button>
        {onMove && <button type="button" role="menuitem" onClick={() => { onClose(); onMove(); }}><FolderInput className="i" aria-hidden="true" />Move to project…</button>}
        {onExport && <ExportItem steps={steps} onExport={() => { onClose(); onExport(); }} />}
        {onReveal && <button type="button" role="menuitem" onClick={() => { onClose(); onReveal(); }}><FolderOpen className="i" aria-hidden="true" />Open folder</button>}
        <button type="button" role="menuitem" className="menu__danger" onClick={() => { onClose(); onDelete(); }}><Trash2 className="i" aria-hidden="true" />Delete…</button>
      </div>
    </Popover>
  );
}
