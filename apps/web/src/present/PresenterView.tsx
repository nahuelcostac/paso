import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { keyAction } from './navigation';
import { LASER_COLOR, LASER_CURSOR_SIZE, laserCursorImage } from './laser-trail';
import { connectPresenter, type AudiencePreview, type LaserPaths, type PresenterPointer, type PresenterSnapshot, type SaveNotes, type StepMove } from './presenter-channel';
import { PresentNotes } from './PresentNotes';
import { SceneButton } from './SceneButton';
import '../styles/present.css';

function Elapsed({ startedAt }: { startedAt: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - startedAt) / 1000));
  const pad = (value: number) => String(value).padStart(2, '0');
  const elapsed = `${pad(Math.floor(seconds / 3600))}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`;
  return <time role="timer" aria-label="Elapsed time" dateTime={`PT${seconds}S`}>{elapsed}</time>;
}

function PreviewImage({ image, alt, style }: { image: Blob; alt: string; style?: CSSProperties }) {
  // The key changes with the picture. Panning sends the same blob with a new transform.
  const [picture] = useState(() => image);
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const next = URL.createObjectURL(picture);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [picture]);
  return <img src={url} alt={alt} style={style} draggable={false} />;
}

function CurrentPreview({ view, pointer, laser, theme }: {
  view: AudiencePreview; pointer: PresenterPointer; laser: LaserPaths; theme: PresenterSnapshot['theme'];
}) {
  const { viewport, zoom, picture } = view;
  const x = (value: number) => `${value / viewport.width * 100}%`;
  const y = (value: number) => `${value / viewport.height * 100}%`;
  const rect = picture?.rect;
  return <div className="presenter__preview presenter__preview--current" style={{ aspectRatio: `${viewport.width} / ${viewport.height}` }}>
    <div className="present__paper" style={{ background: picture?.paper }} />
    {picture && rect ? <div className="present__stage" data-motion={view.motion}
      style={{ transform: `translate(${x(zoom.x)}, ${y(zoom.y)}) scale(${zoom.scale})` }}>
      <PreviewImage key={picture.key} image={picture.image} alt="Current step preview"
        style={{ left: x(rect.left), top: y(rect.top), width: x(rect.width), height: y(rect.height) }} />
    </div> : <p>{view.failed ? "Couldn't draw the preview." : 'Preparing preview…'}</p>}
    {laser.length > 0 && <svg className="laser" viewBox={`0 0 ${viewport.width} ${viewport.height}`} preserveAspectRatio="none" aria-hidden="true">
      {laser.map(([stroke, outline]) => <path key={stroke} d={outline} fill={LASER_COLOR} />)}
    </svg>}
    {pointer && <img className="presenter__pointer" src={laserCursorImage(theme)} alt="" aria-hidden="true" draggable={false}
      style={{ left: `${pointer.x * 100}%`, top: `${pointer.y * 100}%`, width: x(LASER_CURSOR_SIZE), height: y(LASER_CURSOR_SIZE) }} />}
  </div>;
}

export default function PresenterView({ session }: { session: string }) {
  const [snapshot, setSnapshot] = useState<PresenterSnapshot>();
  const [pointer, setPointer] = useState<PresenterPointer>(null);
  const [laser, setLaser] = useState<LaserPaths>([]);
  const [ended, setEnded] = useState(false);
  const remote = useRef<ReturnType<typeof connectPresenter>>(undefined);
  const root = useRef<HTMLElement>(null);
  const notes = useRef<HTMLElement>(null);
  const current = snapshot?.current;
  const next = snapshot?.next;
  const audience = snapshot?.audience;
  // Keep the 16:10 next preview smaller in both dimensions, including on an ultrawide audience display.
  const nextWidth = audience ? 75 * Math.min(1, (16 / 10) * audience.viewport.height / audience.viewport.width) : 75;

  useEffect(() => {
    document.title = 'Presenter view | Paso';
    root.current?.focus();
    const channel = connectPresenter(session, {
      update: setSnapshot,
      end: () => { setEnded(true); window.close(); },
      point: setPointer,
      drawLaser: setLaser,
    });
    remote.current = channel;
    const detach = () => channel.detach();
    window.addEventListener('pagehide', detach);
    return () => {
      window.removeEventListener('pagehide', detach);
      channel.close();
      remote.current = undefined;
    };
  }, [session]);
  useEffect(() => {
    if (snapshot) document.documentElement.dataset.theme = snapshot.theme;
  }, [snapshot]);
  const stepId = current?.id;
  useEffect(() => {
    if (notes.current) notes.current.scrollTop = 0;
    // A scene's button goes once its scene is open, and the focus with it.
    if (stepId && document.activeElement === document.body) root.current?.focus();
  }, [stepId]);
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (event.target instanceof Element && event.target.closest('.present-notes__editor')) return;
      if (event.target instanceof Node && notes.current?.contains(event.target) && ['PageUp', 'PageDown', 'Home', 'End'].includes(event.key)) return;
      const action = keyAction(event);
      if (!action) return;
      event.preventDefault();
      if (action === 'exit') window.close();
      else if (!ended && current) remote.current?.move(action, event.repeat);
    };
    window.addEventListener('keydown', press);
    return () => window.removeEventListener('keydown', press);
  }, [ended, current]);
  const move = (action: StepMove) => remote.current?.move(action);
  const save: SaveNotes = async (edit) => remote.current ? remote.current.saveNotes(edit) : 'The presentation is unavailable.';

  return <main ref={root} className="presenter" aria-label="Presenter view" tabIndex={-1}>
    <header className="presenter__head">
      <div className="presenter__identity">
        <h1>Presenter view</h1>
        {snapshot && !ended && <p role="status" aria-label={`Scene: ${snapshot.scene}`}>{snapshot.scene}</p>}
      </div>
      {snapshot && !ended && <Elapsed startedAt={snapshot.startedAt} />}
      <button type="button" className="icon-btn" aria-label="Close presenter view" title="Close presenter view" onClick={() => window.close()}>
        <X className="i" aria-hidden="true" />
      </button>
    </header>
    {ended || !current ? <p className="presenter__waiting" role="status">{ended ? 'Presentation ended.' : 'Waiting for the presentation…'}</p> : <>
      <div className="presenter__body">
        <section ref={notes} className="presenter__notes" aria-label="Speaker notes" tabIndex={0}>
          <PresentNotes heading={current.title || `Step ${current.number}`} scene={snapshot?.scene ?? ''} step={current} save={save} />
        </section>
        <aside className="presenter__previews" aria-label="Step previews">
          {snapshot && audience && <section aria-label="Current step">
            <h2>Current step</h2>
            <CurrentPreview view={audience} pointer={pointer} laser={laser} theme={snapshot.theme} />
          </section>}
          <section aria-label="Next step">
            <h2>Next step{next?.scene !== undefined && <span className="presenter__next-scene">Next scene: {next.scene}</span>}</h2>
            {next && <div className="presenter__preview" style={{ width: `${nextWidth}%` }}>
              <div className="present__paper" style={{ background: next.picture?.paper }} />
              {next.picture ? <PreviewImage key={next.picture.key} image={next.picture.image} alt="Next step preview" /> :
                <p>{next.failed ? "Couldn't draw the preview." : 'Preparing preview…'}</p>}
            </div>}
            <p className="presenter__next-title">{next ? next.title || `Step ${next.scene === undefined ? current.number + 1 : 1}` : 'End of scene'}</p>
          </section>
        </aside>
      </div>
      <nav className="presenter__nav" aria-label="Step navigation">
        {snapshot?.problem && <p className="presenter__problem" role="alert">{snapshot.problem}</p>}
        {snapshot?.scenes?.previous !== undefined && <SceneButton direction="previous" name={snapshot.scenes.previous} className="btn btn--soft presenter__scene" onClick={() => move('previous')} />}
        <div className="presenter__steps">
          <button type="button" className="btn btn--soft" disabled={current.number <= 1} aria-keyshortcuts="ArrowLeft PageUp" onClick={() => move('previous')}>
            <ChevronLeft className="i" aria-hidden="true" />Previous
          </button>
          <span role="status">Step {current.number} of {current.count}</span>
          <button type="button" className="btn btn--soft" disabled={current.number >= current.count} aria-keyshortcuts="ArrowRight PageDown" onClick={() => move('next')}>
            Next<ChevronRight className="i" aria-hidden="true" />
          </button>
        </div>
        {snapshot?.scenes?.next !== undefined && <SceneButton direction="next" name={snapshot.scenes.next} className="btn btn--soft presenter__scene presenter__scene--next" onClick={() => move('next')} />}
      </nav>
    </>}
  </main>;
}
