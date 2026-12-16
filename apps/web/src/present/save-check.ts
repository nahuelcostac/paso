import type { Scene } from '@paso/shared';
import type { StepStore } from '../editor/step-store';

/**
 * Saves every step with local work, then says why the scene can't be read from the service yet, if it can't: Present
 * and the export both read the steps from there. Undefined when everything in the scene is saved. `action` is what can't
 * be done, as in “Can't present”.
 */
export async function saveScene(store: StepStore, projectId: string, scene: Pick<Scene, 'id' | 'stepIds'>, action: string): Promise<string | undefined> {
  await store.flushAll();
  // A step no longer in the scene will not be read, whatever happened to it.
  const blocked = store.unresolved().find(({ target }) => target.projectId === projectId && target.sceneId === scene.id && scene.stepIds.includes(target.stepId));
  if (!blocked) return undefined;
  const number = scene.stepIds.indexOf(blocked.target.stepId) + 1;
  return blocked.status === 'conflict' ? `Can't ${action}: step ${number} has a conflict.` : `Can't ${action}: step ${number} couldn't be saved.`;
}
