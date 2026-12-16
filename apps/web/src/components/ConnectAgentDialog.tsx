import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Check, Copy, Pencil, Plug, Trash2, TriangleAlert } from 'lucide-react';
import { ApiRequestError, UnavailableError, type AgentSetup, type ApiClient, type ConnectedAgent, type ExternalSession } from '../lib/api';
import { harnessConfigs, type ConfigHarness } from '../lib/agent-config';
import { whenLabel } from '../lib/format';
import { Dialog } from './Dialog';
import '../styles/connect.css';

const HARNESS_KEY = 'paso.connect-harness';
const readHarness = (): ConfigHarness => {
  try {
    const stored = window.localStorage.getItem(HARNESS_KEY);
    return stored === 'codex' || stored === 'cursor' || stored === 'agy' || stored === 'other' ? stored : 'claude';
  } catch { return 'claude'; }
};

const problem = (error: unknown, fallback: string) => {
  if (error instanceof UnavailableError) return 'No connection to the local service.';
  if (error instanceof ApiRequestError && ['NAME_TAKEN', 'VALIDATION_ERROR', 'CLIENTS_UNREADABLE'].includes(error.code)) {
    return error.code === 'VALIDATION_ERROR' ? 'Use a name of 1 to 60 characters.' : error.message;
  }
  return fallback;
};

/** Text with a button that copies it, as in a terminal. */
function Snippet({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const code = useRef<HTMLPreElement>(null);
  useEffect(() => { if (!copied) return; const timer = setTimeout(() => setCopied(false), 1600); return () => clearTimeout(timer); }, [copied]);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setCopied(true); }
    catch {
      // Without the clipboard, the text is selected so it can be copied by hand.
      const selection = window.getSelection();
      if (code.current && selection) { selection.selectAllChildren(code.current); }
    }
  };
  return (
    <div className="connect__snippet">
      <pre ref={code} className="connect__code" tabIndex={0} aria-label={label}><code>{text}</code></pre>
      <button type="button" className="btn btn--soft connect__copy" onClick={() => void copy()} aria-label={copied ? 'Copied' : `Copy the ${label}`}>
        {copied ? <Check className="i" aria-hidden="true" /> : <Copy className="i" aria-hidden="true" />}{copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}

/** How to set up one new credential in each harness. Shown once: the credential is not kept in clear anywhere. */
function Configuration({ name, token, setup, onDone }: { name: string; token: string; setup: AgentSetup; onDone: () => void }) {
  const [harness, setHarness] = useState<ConfigHarness>(readHarness);
  const id = useId();
  const configs = harnessConfigs(setup, token);
  const shown = configs.find((config) => config.id === harness) ?? configs[0];
  const choose = (next: ConfigHarness) => {
    setHarness(next);
    try { window.localStorage.setItem(HARNESS_KEY, next); } catch { /* only a convenience */ }
  };
  return (
    <section className="connect__created" aria-labelledby={`${id}-title`}>
      <h3 className="connect__heading" id={`${id}-title`}>Set up “{name}”</h3>
      <div className="connect__harnesses" role="radiogroup" aria-label="Agent">
        {configs.map((config) => (
          <label key={config.id} className="connect__harness">
            <input type="radio" name={`${id}-harness`} value={config.id} checked={config.id === shown.id} onChange={() => choose(config.id)} />
            {config.label}
          </label>
        ))}
      </div>
      {shown.snippets.map((snippet) => (
        <div key={snippet.where} className="connect__step">
          <p className="connect__where">{snippet.where}</p>
          <Snippet text={snippet.text} label={snippet.kind === 'command' ? `${shown.label} command` : `${shown.label} configuration`} />
        </div>
      ))}
      <p className="connect__note">
        <TriangleAlert className="i" aria-hidden="true" />
        <span>This is the only time the credential is shown. Keep it in the agent's own settings, never in a project's files or a prompt. If you lose it, revoke it and connect the agent again.</span>
      </p>
      <div className="connect__done"><button type="button" className="btn btn--soft" onClick={onDone}>Done</button></div>
    </section>
  );
}

/** One connected agent: its name and use, renamed or revoked in place. */
function AgentRow({ agent, working, onRename, onRevoke }: {
  agent: ConnectedAgent; working: boolean;
  onRename: (name: string) => Promise<string | undefined>; onRevoke: () => Promise<string | undefined>;
}) {
  const [mode, setMode] = useState<'view' | 'rename' | 'revoke'>('view');
  const [draft, setDraft] = useState(agent.name);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const meta = [`Added ${whenLabel(agent.createdAt)}`, agent.lastUsedAt ? `last used ${whenLabel(agent.lastUsedAt)}` : 'not used yet'].join(' · ');
  const rename = async (event: FormEvent) => {
    event.preventDefault();
    if (draft.trim() === agent.name) { setMode('view'); return; }
    setBusy(true);
    const failed = await onRename(draft);
    setBusy(false);
    if (failed) setError(failed); else { setMode('view'); setError(undefined); }
  };
  return (
    <li className="connect__agent">
      {mode === 'rename' ? (
        <form className="connect__rename" onSubmit={(event) => void rename(event)}>
          <div className="namefield">
            <input
              aria-label={`New name for ${agent.name}`} value={draft} maxLength={60} autoFocus disabled={busy}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); setMode('view'); setDraft(agent.name); setError(undefined); } }}
            />
            {error && <p className="namefield__error" role="alert">{error}</p>}
          </div>
          <button type="submit" className="btn btn--soft" disabled={busy}>Save</button>
        </form>
      ) : (
        <div className="connect__agent-main">
          <span className="connect__agent-name">{agent.name}</span>
          {working && <span className="chip chip--agent">Working</span>}
          <span className="connect__agent-meta">{meta}</span>
        </div>
      )}
      {mode === 'view' && (
        <div className="connect__agent-actions">
          <button type="button" className="icon-btn" aria-label={`Rename ${agent.name}`} title="Rename" onClick={() => { setDraft(agent.name); setMode('rename'); }}>
            <Pencil className="i" aria-hidden="true" />
          </button>
          <button type="button" className="icon-btn" aria-label={`Revoke ${agent.name}`} title="Revoke" onClick={() => setMode('revoke')}>
            <Trash2 className="i" aria-hidden="true" />
          </button>
        </div>
      )}
      {mode === 'revoke' && (
        <div className="connect__revoke" role="group" aria-label={`Revoke ${agent.name}`}>
          <p>Revoke “{agent.name}”? It can no longer use your boards. What it changed stays, and can still be undone.</p>
          {error && <p className="dialog__error" role="alert">{error}</p>}
          <div className="connect__revoke-actions">
            <button type="button" className="btn btn--soft" data-autofocus autoFocus disabled={busy} onClick={() => { setMode('view'); setError(undefined); }}>Cancel</button>
            <button type="button" className="btn btn--danger" disabled={busy} onClick={async () => {
              setBusy(true);
              const failed = await onRevoke();
              setBusy(false);
              if (failed) setError(failed);
            }}>Revoke</button>
          </div>
        </div>
      )}
    </li>
  );
}

/**
 * Settings › “Connect an agent…”: credentials for agents the person runs outside Paso (Claude Code, Codex, Cursor,
 * Antigravity or any MCP client). Each one is named, can be revoked on its own, and comes with the configuration to paste
 * into that harness, shown once.
 */
export function ConnectAgentDialog({ api, external, onClose }: { api: ApiClient; external: ExternalSession[]; onClose: () => void }) {
  const [agents, setAgents] = useState<ConnectedAgent[]>();
  const [setup, setSetup] = useState<AgentSetup>();
  const [loadError, setLoadError] = useState<string>();
  const [name, setName] = useState('');
  const [createError, setCreateError] = useState<string>();
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<{ name: string; token: string; setup: AgentSetup }>();
  const nameId = useId();

  const load = async () => {
    try {
      const listing = await api.listConnectedAgents();
      setAgents(listing.clients); setSetup(listing.setup); setLoadError(undefined);
    } catch (error) { setLoadError(problem(error, "Couldn't read the connected agents.")); }
  };
  useEffect(() => { void load(); }, []);

  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || creating) return;
    setCreating(true); setCreateError(undefined);
    try {
      const result = await api.connectAgent(name.trim());
      setCreated({ name: result.client.name, token: result.token, setup: result.setup });
      setName('');
      await load();
    } catch (error) { setCreateError(problem(error, "Couldn't create the credential. Try again.")); }
    finally { setCreating(false); }
  };
  // At work: it has changed something in this session. An agent that only reads is not working.
  const working = new Set(external.filter((session) => session.runs.length > 0).map((session) => session.clientId));

  return (
    <Dialog title="Connect an agent" role="dialog" className="dialog--connect" onClose={onClose}>
      <p className="dialog__text">
        Let an agent you run yourself, such as Claude Code, Codex, Cursor or Antigravity, draw on your boards with Paso's board tools.
        Paso must be open while it works. Each agent gets its own credential, and everything it changes in a session can be undone at once.
      </p>
      {setup && !setup.built && <p className="notice notice--error connect__warning" role="alert"><TriangleAlert className="i" aria-hidden="true" /><span>The board server isn't built yet. Run <code>pnpm build</code>, then connect the agent.</span></p>}
      {setup && !setup.discoverable && <p className="notice notice--error connect__warning" role="alert"><TriangleAlert className="i" aria-hidden="true" /><span>This Paso doesn't tell outside agents where it runs, so they can't reach it.</span></p>}
      {setup?.movable && <p className="notice notice--error connect__warning" role="alert"><TriangleAlert className="i" aria-hidden="true" /><span>{setup.platform === 'linux' ? 'Paso is running from an AppImage temporary mount. Outside agent configurations will stop working after you close Paso.' : 'Paso is running from a disk image or a temporary copy. Move it to Applications and open it from there first, or the configuration will stop working.'}</span></p>}
      {loadError && <p className="dialog__error" role="alert">{loadError}</p>}

      {created ? (
        <Configuration name={created.name} token={created.token} setup={created.setup} onDone={() => setCreated(undefined)} />
      ) : (
        <form className="connect__form" onSubmit={(event) => void create(event)}>
          <label className="connect__label" htmlFor={nameId}>New agent</label>
          <div className="connect__row">
            <input
              id={nameId} className="connect__input" value={name} maxLength={60} placeholder="Claude Code on this computer"
              data-autofocus onChange={(event) => setName(event.target.value)} disabled={creating || !setup}
            />
            <button type="submit" className="btn btn--primary" disabled={creating || !name.trim() || !setup}>
              <Plug className="i" aria-hidden="true" />Connect
            </button>
          </div>
          {createError && <p className="dialog__error" role="alert">{createError}</p>}
        </form>
      )}

      <section className="connect__list" aria-labelledby={`${nameId}-agents`}>
        <h3 className="connect__heading" id={`${nameId}-agents`}>Connected agents</h3>
        {agents === undefined ? (!loadError && <p className="connect__empty">Loading…</p>)
          : agents.length === 0 ? <p className="connect__empty">No agent is connected yet.</p>
          : (
            <ul className="connect__agents">
              {agents.map((agent) => (
                <AgentRow
                  key={agent.id} agent={agent} working={working.has(agent.id)}
                  onRename={async (next) => {
                    try { const renamed = await api.renameConnectedAgent(agent.id, next.trim()); setAgents((all) => all?.map((item) => item.id === renamed.id ? renamed : item)); return undefined; }
                    catch (error) { return problem(error, "Couldn't rename it. Try again."); }
                  }}
                  onRevoke={async () => {
                    try { await api.revokeConnectedAgent(agent.id); setAgents((all) => all?.filter((item) => item.id !== agent.id)); return undefined; }
                    catch (error) { return problem(error, "Couldn't revoke it. Try again."); }
                  }}
                />
              ))}
            </ul>
          )}
      </section>
      <div className="dialog__actions">
        <button type="button" className="btn btn--soft" onClick={onClose}>Close</button>
      </div>
    </Dialog>
  );
}
