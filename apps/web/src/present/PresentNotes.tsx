import { useId, useRef, useState, type ReactNode } from 'react';
import { Pencil } from 'lucide-react';
import { MAX_SPEAKER_NOTES_LENGTH } from '@paso/shared';
import type { NotesEdit, SaveNotes } from './presenter-channel';
import '../styles/notes.css';

type Draft = NotesEdit & { number: number };

export function PresentNotes({ heading, step, save }: {
  heading: ReactNode;
  step: { id: string; number: number; notes?: string };
  save: SaveNotes;
}) {
  const [draft, setDraft] = useState<Draft>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const field = useId();
  const edit = useRef<HTMLButtonElement>(null);
  const finish = () => {
    setError(undefined);
    setDraft(undefined);
    requestAnimationFrame(() => edit.current?.focus());
  };
  const submit = async () => {
    if (!draft || saving) return;
    if (draft.before === draft.notes) { finish(); return; }
    setSaving(true);
    setError(undefined);
    const problem = await save({ stepId: draft.stepId, before: draft.before, notes: draft.notes }).catch(() => "Couldn't save the notes. Try again.");
    setSaving(false);
    if (problem) setError(problem);
    else finish();
  };
  const notes = step.notes ?? '';

  return <>
    <div className="present-notes__header">
      <h2>{heading}</h2>
      {!draft && <button className="btn btn--soft" ref={edit} type="button" onClick={() => setDraft({ stepId: step.id, number: step.number, before: notes, notes })}>
        <Pencil className="i" aria-hidden="true" />Edit notes
      </button>}
    </div>
    {draft ? <form className="notes-editor present-notes__editor" onSubmit={(event) => { event.preventDefault(); void submit(); }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        if (!saving) finish();
      }}>
      <label htmlFor={field}>Speaker notes for step {draft.number}</label>
      <textarea id={field} autoFocus rows={5} value={draft.notes} maxLength={MAX_SPEAKER_NOTES_LENGTH} readOnly={saving}
        onChange={(event) => setDraft({ ...draft, notes: event.currentTarget.value })} />
      {error && <p className="present-notes__error" role="alert">{error}</p>}
      <div className="notes-editor__foot">
        <button type="button" className="btn btn--soft" disabled={saving} onClick={finish}>Cancel</button>
        <button type="submit" className="btn btn--primary" disabled={saving || draft.notes.length > MAX_SPEAKER_NOTES_LENGTH}>
          {saving ? 'Saving…' : 'Save notes'}
        </button>
      </div>
    </form> : <p className="speaker-copy" data-empty={!notes.trim() || undefined}>{notes.trim() ? notes : 'No speaker notes for this step.'}</p>}
  </>;
}
