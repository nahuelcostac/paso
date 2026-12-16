import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiRequestError, type ApiClient } from '../lib/api';
import type { ServiceEvent } from '../state/projects-store';
import { loadDeck, type Deck } from './pages';

/** Saving one change emits several events. */
const RELOAD_DELAY_MS = 150;

/** A scene's steps as last read, and why the newest read failed, if it did. Both when only an older read worked. */
export type DeckRead = { deck?: Deck; error?: unknown };

/** The scene is not there any more, as opposed to a service that is away for now. */
export const isGone = (error: unknown) => error instanceof ApiRequestError && error.status === 404;
/** The service is there, and says the scene's files can't be read. */
export const isInvalid = (error: unknown) => error instanceof ApiRequestError && error.status === 422;
const signature = (deck: Deck) => JSON.stringify(deck.steps.map((step) => [step.id, step.revision]));

/**
 * The steps of the scenes a presentation needs now: the one on screen and, near its ends, its neighbours. The service
 * is the source: each scene is read when it is first wanted, and again whenever it changes there. When the service is
 * away, what was read stays, so what is ready can still be presented.
 */
export function useDecks(api: ApiClient, projectId: string, subscribeEvents: (listener: (event: ServiceEvent) => void) => () => void) {
  const [reads, setReads] = useState<Readonly<Record<string, DeckRead>>>({});
  const wanted = useRef<readonly string[]>([]);
  /** The newest read of each scene. The numbers never repeat, so an answer for a scene forgotten since is not taken for a newer one. */
  const turns = useRef(new Map<string, number>());
  const count = useRef(0);

  const read = useCallback(async (sceneId: string): Promise<DeckRead> => {
    const turn = ++count.current;
    turns.current.set(sceneId, turn);
    let result: DeckRead;
    try { result = { deck: await loadDeck(api, projectId, sceneId) }; } catch (error) { result = { error }; }
    // An older answer never replaces a newer one.
    if (turns.current.get(sceneId) === turn) setReads((current) => {
      const before = current[sceneId];
      const same = before?.deck && result.deck && signature(before.deck) === signature(result.deck);
      if (same && !before.error) return current;
      const deck = same || (result.error && !isGone(result.error)) ? before?.deck : result.deck;
      return { ...current, [sceneId]: { deck, error: result.error } };
    });
    return result;
  }, [api, projectId]);

  /** Reads the scenes not read yet, and forgets those no longer near. */
  const want = useCallback((sceneIds: readonly string[]) => {
    wanted.current = sceneIds;
    for (const id of [...turns.current.keys()]) if (!sceneIds.includes(id)) turns.current.delete(id);
    setReads((current) => Object.keys(current).every((id) => sceneIds.includes(id)) ? current
      : Object.fromEntries(Object.entries(current).filter(([id]) => sceneIds.includes(id))));
    for (const id of sceneIds) if (!turns.current.has(id)) void read(id);
  }, [read]);

  useEffect(() => {
    const changed = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = subscribeEvents((event) => {
      const sceneId = event.kind === 'step' ? event.sceneId : event.kind === 'scene' ? event.id : undefined;
      if (event.type === 'ready') for (const id of wanted.current) changed.add(id);
      else if (event.projectId === projectId && sceneId && wanted.current.includes(sceneId)) changed.add(sceneId);
      else return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        for (const id of changed) if (wanted.current.includes(id)) void read(id);
        changed.clear();
      }, RELOAD_DELAY_MS);
    });
    return () => { clearTimeout(timer); unsubscribe(); };
  }, [subscribeEvents, projectId, read]);

  return { reads, read, want };
}
