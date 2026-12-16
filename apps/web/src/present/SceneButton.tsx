import { ArrowLeft, ArrowRight } from 'lucide-react';
import type { SceneDirection } from './scenes';

/** Goes to the scene before or after the one presented, by its name. It shows only at that end of the scene, in both windows. */
export function SceneButton({ direction, name, className, onClick }: { direction: SceneDirection; name: string; className: string; onClick: () => void }) {
  const previous = direction === 'previous';
  const label = `${previous ? 'Previous' : 'Next'} scene: ${name}`;
  return <button type="button" className={className} aria-label={label} title={`${label} (${previous ? '←' : '→'})`}
    aria-keyshortcuts={previous ? 'ArrowLeft PageUp' : 'ArrowRight PageDown'} onClick={onClick}
    // Enter held down clicks again and again, which would run through scenes of one step.
    onKeyDown={(event) => { if (event.repeat && event.key === 'Enter') event.preventDefault(); }}>
    {previous && <ArrowLeft className="i" aria-hidden="true" />}
    <span>{name}</span>
    {!previous && <ArrowRight className="i" aria-hidden="true" />}
  </button>;
}
