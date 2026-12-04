import { TriangleAlert } from 'lucide-react';
import type { UnreadableScene } from '../lib/api';

/** What a scene that can't be read is called: its name, or its ID when even its scene.json can't be read. */
export const unreadableName = (scene: UnreadableScene) => scene.name ?? scene.id;

/** The words shown when someone asks why a loose diagram or a scene can't be opened. */
export function explainUnreadable(scene: UnreadableScene, kind: 'diagram' | 'scene') {
  const others = kind === 'diagram' ? 'your other diagrams' : "the project's other scenes";
  return `“${unreadableName(scene)}” can't be opened: its files aren't valid. ${scene.message} Repair them on disk or restore a copy; ${others} keep working.`;
}

type Props = {
  scene: UnreadableScene;
  /** A loose diagram, in the loose diagrams' list, or a scene, in its project's scene list. */
  kind: 'diagram' | 'scene';
  /** Shows why it can't be opened. */
  onExplain: () => void;
};

/**
 * A loose diagram or a scene whose files can't be read. It is marked in red, as a project that can't be read is, and
 * can't be opened: a click says why, so it can still be found and repaired on disk.
 */
export function UnreadableRow({ scene, kind, onExplain }: Props) {
  const name = unreadableName(scene);
  const label = (
    <>
      <span className={kind === 'diagram' ? 'project__name' : 'scene-row__name'}>{name}</span>
      <span className="visually-hidden">, {kind === 'diagram' ? 'loose diagram' : 'scene'}, can't be opened: {scene.message}</span>
    </>
  );
  const title = `${name} · Can't be opened: ${scene.message}`;
  if (kind === 'diagram') {
    return (
      <li>
        <div className="project project--loose project--error" data-unreadable="true">
          <TriangleAlert className="i project__alert" aria-hidden="true" />
          <button type="button" className="project__open" title={title} onClick={onExplain}>{label}</button>
        </div>
      </li>
    );
  }
  return (
    <li>
      <div className="scene-row scene-row--error" data-unreadable="true">
        <TriangleAlert className="i scene-row__num" aria-hidden="true" />
        <button type="button" className="scene-row__open" title={title} onClick={onExplain}>{label}</button>
      </div>
    </li>
  );
}
