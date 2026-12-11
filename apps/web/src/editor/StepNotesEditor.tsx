import { useId, useRef } from 'react';
import { Undo2 } from 'lucide-react';
import { MAX_SPEAKER_NOTES_LENGTH } from '@paso/shared';
import type { Session, StepStore } from './step-store';
import '../styles/notes.css';

export function StepNotesEditor({ store, session, showLabel = true }: {
  store: StepStore; session: Session; showLabel?: boolean;
}) {
  const field = useId();
  const group = useRef(Symbol());
  const notes = session.document.speakerNotes ?? '';
  const status = {
    saved: 'Saved', dirty: 'Saving…', saving: 'Saving…', failed: 'Save failed', conflict: 'Save conflict',
  }[session.status];
  return <div className="notes-editor">
    <label htmlFor={field} className={showLabel ? undefined : 'visually-hidden'}>Speaker notes</label>
    <textarea
      id={field} value={notes} placeholder="What will you say on this step?"
      rows={5} maxLength={MAX_SPEAKER_NOTES_LENGTH} data-autofocus
      onFocus={() => { group.current = Symbol(); }}
      onChange={(event) => store.setSpeakerNotes(session, event.currentTarget.value, group.current)}
    />
    <div className="notes-editor__foot">
      <span role="status">{status}</span>
      {notes.length >= MAX_SPEAKER_NOTES_LENGTH && <span>20,000 character limit</span>}
      {session.status === 'failed' && <button type="button" className="btn btn--soft" onClick={() => void store.flush(session.target)}>Retry saving</button>}
      <button type="button" className="btn btn--soft" disabled={!session.notesUndo?.values.length} onClick={() => store.undoSpeakerNotes(session)}>
        <Undo2 className="i" aria-hidden="true" />Undo notes
      </button>
    </div>
  </div>;
}
