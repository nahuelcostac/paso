import { useEffect, useState, useSyncExternalStore } from 'react';
import type { StepStore, Target } from '../editor/step-store';
import { StepNotesEditor } from '../editor/StepNotesEditor';
import { Dialog } from './Dialog';

export function StepNotesDialog({ store, target, number, onClose }: {
  store: StepStore; target: Target; number: number; onClose: () => void;
}) {
  const { projectId, sceneId, stepId } = target;
  useSyncExternalStore(store.subscribe, store.getSnapshot);
  const session = store.session(target);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    void store.load({ projectId, sceneId, stepId }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [store, projectId, sceneId, stepId]);

  return <Dialog role="dialog" title={`Speaker notes for step ${number}`} onClose={onClose} className="notes-dialog">
    {session ? <StepNotesEditor store={store} session={session} showLabel={false} /> :
      failed ? <p className="dialog__error" role="alert">Couldn't load the step.</p> : <p className="dialog__text" role="status">Loading notes…</p>}
    {session?.status === 'conflict' && <p className="dialog__error" role="alert">This step changed outside Paso. Your local notes are kept. Open the step on the Canvas to resolve the conflict.</p>}
    <div className="dialog__actions">
      <button type="button" className="btn btn--soft" data-autofocus={session ? undefined : true} onClick={onClose}>Done</button>
    </div>
  </Dialog>;
}
