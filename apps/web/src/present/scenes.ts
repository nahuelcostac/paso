import type { Scene } from '@paso/shared';
import { unreadableName } from '../components/UnreadableRow';
import type { UnreadableScene } from '../lib/api';

/** A scene as Present finds it on its way. `unreadable` marks one whose files weren't valid when listed: it is not taken for an empty one, so Present stops at it and says why. */
export type PresentScene = Pick<Scene, 'id' | 'name' | 'stepIds'> & { unreadable?: true };
export type SceneDirection = 'previous' | 'next';

/** The project's readable `scenes`, already in its order, with each one that can't be read put in its place in `sceneIds`. */
export function presentScenes(sceneIds: readonly string[], scenes: readonly Scene[], unreadable: readonly UnreadableScene[]): PresentScene[] {
  const result: PresentScene[] = [...scenes];
  const indexOf = (id: string) => result.findIndex((scene) => scene.id === id);
  sceneIds.forEach((id, place) => {
    const broken = unreadable.find((scene) => scene.id === id);
    if (!broken || indexOf(id) >= 0) return;
    const before = sceneIds.slice(0, place).filter((other) => indexOf(other) >= 0).at(-1);
    result.splice(before === undefined ? 0 : indexOf(before) + 1, 0, { id, name: unreadableName(broken), stepIds: [], unreadable: true });
  });
  return result;
}

/** The scenes before or after one, nearest first. Those with no steps are skipped: there is nothing to show. */
export function scenesBeyond(scenes: readonly PresentScene[], sceneId: string, direction: SceneDirection): PresentScene[] {
  const at = scenes.findIndex((scene) => scene.id === sceneId);
  if (at < 0) return [];
  const beyond = direction === 'next' ? scenes.slice(at + 1) : scenes.slice(0, at).reverse();
  return beyond.filter((scene) => scene.unreadable || scene.stepIds.length > 0);
}
