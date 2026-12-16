import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Play } from 'lucide-react';
import type { Scene } from '@paso/shared';
import type { ApiClient } from '../lib/api';
import type { StepStore } from '../editor/step-store';
import type { ServiceEvent } from '../state/projects-store';
import { PresentFullscreen } from './fullscreen';
import { saveScene } from './save-check';
import type { PresentScene } from './scenes';
import '../styles/present.css';

const Presentation = lazy(() => import('./Presentation'));

/**
 * Present: the top bar's one primary action. Everything in the scene is saved before it starts, because the
 * presentation reads from the service. Local work that cannot be saved stops it, and the person is told why.
 */
export function PresentButton({ api, store, subscribeEvents, projectId, scene, scenes, stepId, onShowStep }: {
  api: ApiClient; store: StepStore; projectId: string; stepId: string | undefined;
  /** The open scene: the presentation starts in it. */
  scene: Scene | undefined;
  /** The project's scenes, in order: the presentation goes on from one to the next. A loose diagram is on its own. */
  scenes: readonly PresentScene[];
  subscribeEvents: (listener: (event: ServiceEvent) => void) => () => void;
  /** Leaving lands on the scene and step last shown. */
  onShowStep: (sceneId: string, stepId: string) => void;
}) {
  const [presenting, setPresenting] = useState<{ sceneId: string; stepId: string | undefined; openSceneId: string }>();
  const [notice, setNotice] = useState<string>();
  const fullscreen = useMemo(() => new PresentFullscreen(), []);
  const button = useRef<HTMLButtonElement>(null);
  const preparing = useRef(false);
  const empty = !scene || scene.stepIds.length === 0;

  const start = async () => {
    if (empty || preparing.current) return;
    preparing.current = true;
    setNotice(undefined);
    try {
      const problem = await saveScene(store, projectId, scene, 'present');
      if (problem) { setNotice(problem); return; }
      // Saving is quick, so the browser still counts this as the person's click. If it took too long, fullscreen is refused and the presentation fills the window.
      fullscreen.enter();
      setPresenting({ sceneId: scene.id, openSceneId: scene.id, stepId: scene.stepIds.includes(stepId ?? '') ? stepId : scene.stepIds[0] });
    } finally { preparing.current = false; }
  };
  const leave = (last: { sceneId: string; stepId: string | undefined }, message?: string) => {
    fullscreen.exit();
    setPresenting(undefined);
    setNotice(message);
    if (last.stepId && (last.stepId !== stepId || last.sceneId !== scene?.id) && scenes.some((item) => item.id === last.sceneId)) onShowStep(last.sceneId, last.stepId);
    button.current?.focus();
  };
  // The presentation moves between scenes on its own, over the scene that was open when it started. The browser's
  // history can open another one underneath: the presentation ends. When that scene is deleted, the app opens another
  // by itself, and the presentation goes on.
  const openId = scene?.id;
  useEffect(() => {
    if (!presenting || !openId || openId === presenting.openSceneId) return;
    if (scenes.some((item) => item.id === presenting.openSceneId)) { fullscreen.exit(); setPresenting(undefined); }
    else setPresenting({ ...presenting, openSceneId: openId });
  }, [presenting, openId, scenes, fullscreen]);
  useEffect(() => () => fullscreen.exit(), [fullscreen]);

  return <>
    {notice && <span className="present-error" role="alert"><span className="present-error__text" title={notice}>{notice}</span><button type="button" className="icon-btn" aria-label="Dismiss notice" onClick={() => setNotice(undefined)}>×</button></span>}
    <button ref={button} type="button" className="btn btn--primary" disabled={empty} title={empty ? 'This scene has no steps to present' : 'Present'} onClick={() => void start()}>
      <Play className="i" aria-hidden="true" />Present
    </button>
    {presenting && createPortal(<Suspense fallback={<div className="present" />}>
      <Presentation api={api} store={store} projectId={projectId} scenes={scenes} startSceneId={presenting.sceneId} startStepId={presenting.stepId} subscribeEvents={subscribeEvents} fullscreen={fullscreen} onLeave={leave} />
    </Suspense>, document.body)}
  </>;
}
