import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { keyAction } from './navigation';
import { connectPresenter, type PresenterSnapshot, type StepMove } from './presenter-channel';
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

function NextImage({ image }: { image: Blob }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const next = URL.createObjectURL(image);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [image]);
  return <img src={url} alt="Next step preview" draggable={false} />;
}

export default function PresenterView({ session }: { session: string }) {
  const [snapshot, setSnapshot] = useState<PresenterSnapshot>();
  const [ended, setEnded] = useState(false);
  const remote = useRef<ReturnType<typeof connectPresenter>>(undefined);
  const root = useRef<HTMLElement>(null);
  const notes = useRef<HTMLElement>(null);
  const current = snapshot?.current;
  const next = snapshot?.next;

  useEffect(() => {
    document.title = 'Presenter view | Paso';
    root.current?.focus();
    const channel = connectPresenter(session, setSnapshot, () => { setEnded(true); window.close(); });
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
  useEffect(() => { if (notes.current) notes.current.scrollTop = 0; }, [current?.number]);
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (event.target instanceof Node && notes.current?.contains(event.target) && ['PageUp', 'PageDown', 'Home', 'End'].includes(event.key)) return;
      const action = keyAction(event);
      if (!action) return;
      event.preventDefault();
      if (action === 'exit') window.close();
      else if (!ended && current) remote.current?.move(action);
    };
    window.addEventListener('keydown', press);
    return () => window.removeEventListener('keydown', press);
  }, [ended, current]);
  const move = (action: StepMove) => remote.current?.move(action);

  return <main ref={root} className="presenter" aria-label="Presenter view" tabIndex={-1}>
    <header className="presenter__head">
      <div className="presenter__identity">
        <h1>Presenter view</h1>
        {snapshot && !ended && <p>{snapshot.scene}</p>}
      </div>
      {snapshot && !ended && <Elapsed startedAt={snapshot.startedAt} />}
      <button type="button" className="icon-btn" aria-label="Close presenter view" title="Close presenter view" onClick={() => window.close()}>
        <X className="i" aria-hidden="true" />
      </button>
    </header>
    {ended || !current ? <p className="presenter__waiting" role="status">{ended ? 'Presentation ended.' : 'Waiting for the presentation…'}</p> : <>
      <div className="presenter__body">
        <section ref={notes} className="presenter__notes" aria-label="Speaker notes" tabIndex={0}>
          <h2>{current.title || `Step ${current.number}`}</h2>
          <p className="speaker-copy" data-empty={!current.notes?.trim() || undefined}>{current.notes?.trim() ? current.notes : 'No speaker notes for this step.'}</p>
        </section>
        <aside className="presenter__next" aria-label="Next step">
          <h2>Next step</h2>
          {next && <div className="presenter__preview">
            <div className="present__paper" style={{ background: next.paper }} />
            {next.image ? <NextImage image={next.image} /> : <p>{next.failed ? "Couldn't draw the preview." : 'Preparing preview…'}</p>}
          </div>}
          <p>{next ? next.title || `Step ${current.number + 1}` : 'End of scene'}</p>
        </aside>
      </div>
      <nav className="presenter__nav" aria-label="Step navigation">
        <button type="button" className="btn btn--soft" disabled={current.number <= 1} aria-keyshortcuts="ArrowLeft PageUp" onClick={() => move('previous')}>
          <ChevronLeft className="i" aria-hidden="true" />Previous
        </button>
        <span role="status">Step {current.number} of {current.count}</span>
        <button type="button" className="btn btn--soft" disabled={current.number >= current.count} aria-keyshortcuts="ArrowRight PageDown" onClick={() => move('next')}>
          Next<ChevronRight className="i" aria-hidden="true" />
        </button>
      </nav>
    </>}
  </main>;
}
