import { useState } from 'react';
import { Undo2, X } from 'lucide-react';
import type { Scene } from '@paso/shared';
import { externalRunAgent, type ExternalSession, type RunSummary } from '../lib/api';
import { countRunChanges, undoableRun, type AgentStore } from '../state/agent-store';
import { UndoDialog, useRunUndo } from './AgentPanel';

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/**
 * An outside agent's session at work on this project: one that has changed something here (it holds a restore point on
 * it). An agent that only reads is not shown. In a loose diagram, only while it is on that diagram.
 */
export function outsideAt(sessions: ExternalSession[], projectId: string | undefined, onlySceneId?: string) {
  return sessions.find((session) => session.runs.some((run) => run.projectId === projectId)
    && (!onlySceneId || (session.projectId === projectId && session.sceneId === onlySceneId)));
}

/**
 * An outside agent's finished run that the person can still undo here: the newest undoable run of the project, when an
 * outside agent made it and its notice was not closed. In a loose diagram, only a run that touched that diagram.
 */
export function outsideRun(runs: RunSummary[] | undefined, dismissed: string[], onlySceneId?: string) {
  const run = undoableRun(runs);
  if (!run || !externalRunAgent(run.label) || dismissed.includes(run.id)) return undefined;
  if (onlySceneId && ![...run.changes.createdScenes.map((scene) => scene.id), ...run.changes.createdSteps.map((step) => step.sceneId), ...run.changes.modifiedSteps.map((step) => step.sceneId)].includes(onlySceneId)) return undefined;
  return run;
}

/**
 * An agent the person runs outside Paso, on the open project: a floating pill at the foot of the main view, as the
 * chat's own agent has. While it works: a pink pulse, its name and scene, the step it is changing, and “Finish”, which
 * ends its session so what it did can be undone now. Once its session ends: what it changed, with “Undo” and a close.
 * On the Canvas it sits over the drawing, centred between Excalidraw's zoom and help, so the step bar stays free.
 */
export function OutsideAgent({ store, projectId, session, run, scenes, onCanvas = false, onOpenStep }: {
  store: AgentStore; projectId: string; session?: ExternalSession; run?: RunSummary; scenes: Scene[]; onCanvas?: boolean;
  onOpenStep: (sceneId: string, stepId: string) => void;
}) {
  const { undo, setUndo, startUndo, confirmUndo } = useRunUndo(store, projectId);
  const [ending, setEnding] = useState(false);
  const [problem, setProblem] = useState<string>();
  const className = `agent-working outside-agent${onCanvas ? ' outside-agent--canvas' : ''}`;
  if (session) {
    const scene = scenes.find((item) => item.id === session.sceneId);
    const sceneIndex = scene ? scenes.indexOf(scene) : -1;
    const stepNumber = scene && session.stepId ? scene.stepIds.indexOf(session.stepId) + 1 : 0;
    const sentence = `“${session.name}” is working${scene ? ` on ${scene.name}` : ''}`;
    return (
      <div className={className} role="status" aria-label="Outside agent working">
        <span className="agent-working__pulse" aria-hidden="true" />
        {problem ? <span className="outside-agent__text outside-agent__error" role="alert">{problem}</span>
          : <span className="outside-agent__text" title={sentence}>{sentence}</span>}
        {stepNumber > 0 && (
          <button
            type="button" className="chip chip--agent" aria-label={`Go to step ${stepNumber} of scene ${sceneIndex + 1}`} title={`Go to step ${stepNumber}`}
            onClick={() => onOpenStep(scene!.id, session.stepId!)}
          >{stepNumber}</button>
        )}
        <button
          type="button" className="btn btn--bare outside-agent__action" disabled={ending}
          title="End its session now, so what it changed can be undone"
          onClick={async () => {
            setEnding(true); setProblem(undefined);
            try { await store.endExternal(session.id); } catch { setProblem("Couldn't end its session."); }
            finally { setEnding(false); }
          }}
        >Finish</button>
      </div>
    );
  }
  if (!run) return null;
  const agent = externalRunAgent(run.label)!;
  const changes = countRunChanges(run);
  const sentence = `“${agent.name}” made ${plural(changes, 'change', 'changes')}`;
  return (
    <>
      <div className={className} role="status" aria-label="Outside agent finished">
        {undo && !undo.plan && undo.error ? <span className="outside-agent__text outside-agent__error" role="alert">{undo.error}</span>
          : <span className="outside-agent__text" title={sentence}>{sentence}</span>}
        <button type="button" className="btn btn--bare outside-agent__action" disabled={undo?.busy} onClick={() => void startUndo(run.id)}>
          <Undo2 className="i" aria-hidden="true" />Undo
        </button>
        <button type="button" className="icon-btn" aria-label="Close" title="Close" onClick={() => store.dismissRun(run.id)}>
          <X className="i" aria-hidden="true" />
        </button>
      </div>
      {undo?.plan && <UndoDialog state={{ ...undo, plan: undo.plan }} scenes={scenes} onCancel={() => setUndo(null)} onConfirm={(force) => void confirmUndo(force)} />}
    </>
  );
}
