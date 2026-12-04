import { randomUUID } from 'node:crypto';
import { isLooseProject } from '@paso/shared';
import { ApiError } from './errors.js';
import type { RunStore } from './runs.js';
import type { Store } from './store.js';

/** A restore point's label for an outside agent's session: `external:<credential id>:<its name then>`. */
export const externalLabel = (clientId: string, name: string) => `external:${clientId}:${name}`;
export function parseExternalLabel(label: string | undefined) {
  const match = /^external:([A-Za-z0-9_-]{16}):(.+)$/s.exec(label ?? '');
  return match ? { clientId: match[1], name: match[2] } : undefined;
}

/** What the app shows of an outside agent at work. */
export type ExternalSessionInfo = {
  id: string; clientId: string; name: string; startedAt: string; lastActiveAt: string;
  /** Where it last read or wrote. */
  projectId?: string; sceneId?: string; stepId?: string;
  /** Its open restore points, one per project it has changed in this session. */
  runs: Array<{ projectId: string; runId: string }>;
};

type Session = {
  id: string; key: string; clientId: string; startedAt: string; lastActiveAt: number;
  place: { projectId?: string; sceneId?: string; stepId?: string };
  runs: Map<string, string>;
  timer?: ReturnType<typeof setTimeout>;
  /** Restore points being opened, per project, so two writes at once open one. */
  opening: Map<string, Promise<void>>;
};

export type ExternalOptions = {
  runs: () => RunStore; store: () => Store;
  /** The credential's current name. */
  name: (clientId: string) => string | undefined;
  broadcast: (event: { type: 'external'; sessions: ExternalSessionInfo[] }) => void;
  /** Without a request for this long, a session ends and its restore points close. Default 90 s. */
  idleMs?: number;
};

const sessionKeyPattern = /^[A-Za-z0-9_-]{8,64}$/;

/**
 * Sessions of agents that run outside Paso. A session is one MCP server process (it sends the same random
 * `X-Paso-Client-Session` on each request), or, for a client that sends none, its credential. Its first write to a
 * project opens a restore point there, as a turn of the in-app chat does, and every later write of that session to the
 * project joins it, so the whole session is undone in one action. The session ends, and its restore points close,
 * when its MCP server stops and says so, when it has made no request for `idleMs`, when the person ends it in the app,
 * when its credential is revoked, when another workspace opens, or when the service stops.
 */
export class ExternalSessions {
  private sessions = new Map<string, Session>();
  private closing = false;

  constructor(private readonly options: ExternalOptions) {}

  private get idleMs() { return this.options.idleMs ?? 90_000; }
  private nameOf(session: Session) { return this.options.name(session.clientId) ?? 'An outside agent'; }

  list(): ExternalSessionInfo[] {
    return [...this.sessions.values()].map((session) => ({
      id: session.id, clientId: session.clientId, name: this.nameOf(session), startedAt: session.startedAt,
      lastActiveAt: new Date(session.lastActiveAt).toISOString(), ...session.place,
      runs: [...session.runs].map(([projectId, runId]) => ({ projectId, runId })),
    }));
  }
  private publish() { this.options.broadcast({ type: 'external', sessions: this.list() }); }

  /** The outside agent holding a restore point on this project, if one does. */
  activeOn(projectId: string) {
    for (const session of this.sessions.values()) if (session.runs.has(projectId)) return { name: this.nameOf(session) };
    return undefined;
  }

  /** Every request of a credential: finds or starts its session, keeps it alive and notes where it works. */
  activity(clientId: string, sessionKey: string | undefined, place: Session['place']) {
    if (this.closing) throw new ApiError(503, 'SERVICE_CLOSING', 'Paso is closing.');
    const key = `${clientId}/${sessionKey && sessionKeyPattern.test(sessionKey) ? sessionKey : 'default'}`;
    let session = this.sessions.get(key);
    let changed = false;
    if (!session) {
      session = { id: randomUUID(), key, clientId, startedAt: new Date().toISOString(), lastActiveAt: Date.now(), place: {}, runs: new Map(), opening: new Map() };
      this.sessions.set(key, session);
      changed = true;
    }
    session.lastActiveAt = Date.now();
    if (place.projectId) {
      const next = { projectId: place.projectId, ...(place.sceneId ? { sceneId: place.sceneId } : {}), ...(place.stepId ? { stepId: place.stepId } : {}) };
      // A read of a whole project keeps the scene it was in, so the app still says which scene it works on.
      if (!place.sceneId && session.place.projectId === place.projectId) Object.assign(next, { sceneId: session.place.sceneId, stepId: session.place.stepId });
      if (JSON.stringify(next) !== JSON.stringify(session.place)) { session.place = JSON.parse(JSON.stringify(next)) as Session['place']; changed = true; }
    }
    clearTimeout(session.timer);
    const current = session;
    session.timer = setTimeout(() => { void this.endSession(current); }, this.idleMs);
    session.timer.unref?.();
    if (changed) this.publish();
    return session;
  }

  /**
   * Before a write: the session's restore point on the project, opened now if it has none. Another agent at work on
   * the project (the in-app chat, or another outside session) refuses the write, so writes are never attributed to
   * someone else's run and each can be undone on its own.
   */
  async beforeWrite(session: Session, projectId: string) {
    const pending = session.opening.get(projectId);
    if (pending) await pending;
    const runs = this.options.runs();
    const active = runs.activeRun(projectId);
    const own = session.runs.get(projectId);
    if (active && active.id === own) return;
    if (active) {
      const other = parseExternalLabel(active.label);
      throw new ApiError(409, 'PROJECT_BUSY', other
        ? `Another outside agent (“${this.options.name(other.clientId) ?? other.name}”) is working on this project. Try again when it has finished.`
        : "Paso's own agent is working on this project. Try again when it has finished.");
    }
    const opening = (async () => {
      const store = this.options.store();
      if (isLooseProject(projectId)) await store.ensureLooseProject();
      const runId = randomUUID();
      await runs.start(store, projectId, { id: runId, label: externalLabel(session.clientId, this.nameOf(session).slice(0, 60)) });
      session.runs.set(projectId, runId);
    })();
    session.opening.set(projectId, opening);
    try { await opening; } finally { session.opening.delete(projectId); }
    this.publish();
  }

  /** After a write: the step it changed is the one the app marks as being changed. */
  afterWrite(session: Session, place: Session['place']) {
    if (!place.projectId || !this.sessions.has(session.key)) return;
    const next = { ...place };
    if (JSON.stringify(next) !== JSON.stringify(session.place)) { session.place = next; this.publish(); }
  }

  /** The MCP server stopped: its session ends now. */
  async end(clientId: string, sessionKey: string | undefined) {
    const session = this.sessions.get(`${clientId}/${sessionKey && sessionKeyPattern.test(sessionKey) ? sessionKey : 'default'}`);
    if (session) await this.endSession(session);
  }
  /** The person ended it in the app. */
  async endById(id: string) {
    const session = [...this.sessions.values()].find((candidate) => candidate.id === id);
    if (!session) throw new ApiError(404, 'NOT_FOUND', "That agent's session has already ended.");
    await this.endSession(session);
  }
  /** Its credential was revoked. */
  async endClient(clientId: string) {
    await Promise.all([...this.sessions.values()].filter((session) => session.clientId === clientId).map((session) => this.endSession(session)));
  }
  /** Another workspace opens, or the service stops. */
  async endAll() {
    await Promise.all([...this.sessions.values()].map((session) => this.endSession(session)));
  }
  async close() {
    this.closing = true;
    await this.endAll();
  }

  private async endSession(session: Session) {
    if (this.sessions.get(session.key) !== session) return;
    this.sessions.delete(session.key);
    clearTimeout(session.timer);
    await Promise.allSettled([...session.opening.values()]);
    const runs = this.options.runs();
    const store = this.options.store();
    await Promise.all([...session.runs].map(async ([projectId, runId]) => {
      // A restore point that is gone (its project deleted) or already closed has nothing left to close.
      try { await runs.finish(store, projectId, runId); } catch { /* nothing to close */ }
    }));
    this.publish();
  }
}
