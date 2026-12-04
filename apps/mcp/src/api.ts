import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import type { Step } from '@paso/shared';
import type { Target } from './input.js';
import { discoverService, discoveryFile, loopbackOrigin, notRunning } from './discovery.js';

/**
 * How the board tools reach Paso. Started by Paso itself (its in-app agents), the MCP server gets the service's
 * address and session token from its parent. Started by an outside harness, it gets a credential for that agent
 * (`PASO_CLIENT_TOKEN`) and finds the running Paso on its own, through the file Paso writes while it runs.
 */
export type Configuration = {
  /** A fixed service origin. Without it, an outside agent reads `discoveryFile` on every call. */
  serviceUrl?: string;
  discoveryFile?: string;
  sessionToken?: string;
  clientToken?: string;
  browserExecutable?: string;
};
export type Envelope<T> = { document: T; revision: string };
export const isOutside = (config: Configuration) => config.clientToken !== undefined;

export function configuration(env: NodeJS.ProcessEnv): Configuration {
  const clientToken = env.PASO_CLIENT_TOKEN;
  if (clientToken !== undefined && env.PASO_SESSION_TOKEN) throw new Error('Set PASO_CLIENT_TOKEN or PASO_SESSION_TOKEN, not both.');
  const serviceUrl = env.PASO_SERVICE_URL === undefined && clientToken !== undefined ? undefined
    : loopbackOrigin(env.PASO_SERVICE_URL ?? 'http://127.0.0.1:3001', 'Invalid PASO_SERVICE_URL. Only an HTTP loopback service origin is allowed, with no credentials, path, query or fragment, such as http://127.0.0.1:<port>.');
  const browserExecutable = env.PASO_MCP_BROWSER_EXECUTABLE;
  if (browserExecutable && resolve(browserExecutable) !== browserExecutable) throw new Error('PASO_MCP_BROWSER_EXECUTABLE must be an absolute path supplied by the host. No browser is downloaded.');
  if (clientToken !== undefined) {
    if (!/^paso-client\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{43}$/.test(clientToken)) {
      throw new Error('PASO_CLIENT_TOKEN is not a Paso agent credential. Copy the configuration again from Paso: Settings > Connect an agent.');
    }
    return { ...(serviceUrl ? { serviceUrl } : { discoveryFile: discoveryFile(env) }), clientToken, browserExecutable };
  }
  if (!env.PASO_SESSION_TOKEN || !/^[A-Za-z0-9_-]{32,256}$/.test(env.PASO_SESSION_TOKEN)) {
    throw new Error('PASO_SESSION_TOKEN is required when Paso starts this server, or PASO_CLIENT_TOKEN for an agent started outside Paso: create one in Paso (Settings > Connect an agent) and paste the configuration it gives. Never put either in tool arguments.');
  }
  return { serviceUrl, sessionToken: env.PASO_SESSION_TOKEN, browserExecutable };
}
export const scenePath = (projectId: string, sceneId?: string) => `/api/projects/${projectId}/scenes${sceneId ? `/${sceneId}` : ''}`;
export const stepPath = (target: Target) => `${scenePath(target.projectId, target.sceneId)}/steps/${target.stepId}`;

export class BoardApi {
  /** One per MCP server process: the service counts this process's writes as one session, undone in one action. */
  readonly clientSession = randomBytes(18).toString('base64url');
  constructor(readonly config: Configuration) {}
  private async origin() {
    return this.config.serviceUrl ?? discoverService(this.config.discoveryFile!);
  }
  private headers(): Record<string, string> {
    return this.config.clientToken !== undefined
      ? { Authorization: `Bearer ${this.config.clientToken}`, 'X-Paso-Client-Session': this.clientSession }
      : { Authorization: `Bearer ${this.config.sessionToken}` };
  }
  private unavailable() {
    return new Error(isOutside(this.config) ? notRunning
      : 'SERVICE_UNAVAILABLE. Start the local Paso service and check PASO_SERVICE_URL. The request was not retried. Read current state before retrying a write with an unknown outcome.');
  }
  async request<T>(path: string, method = 'GET', input?: unknown, revision?: string): Promise<T> {
    let response: Response;
    const origin = await this.origin();
    try {
      response = await fetch(`${origin}${path}`, {
        method, redirect: 'error', signal: AbortSignal.timeout(15_000),
        headers: { ...this.headers(), ...(method === 'GET' ? {} : { 'X-Paso-Actor': 'mcp' }), ...(input === undefined ? {} : { 'Content-Type': 'application/json' }), ...(revision ? { 'If-Match': `"${revision}"` } : {}) },
        body: input === undefined ? undefined : JSON.stringify(input),
      });
    } catch { throw this.unavailable(); }
    if (response.status === 204) return null as T;
    const data = await response.json() as { error?: { code?: string; message?: string } };
    if (!response.ok) {
      if (response.status === 401) {
        throw new Error(isOutside(this.config)
          ? "UNAUTHORIZED. Paso doesn't accept this agent's credential: it was revoked, or the configuration is wrong. Ask the person to connect this agent again in Paso: Settings > Connect an agent."
          : 'UNAUTHORIZED. PASO_SESSION_TOKEN does not match the running service. Ask the host to refresh the MCP environment.');
      }
      if (data.error?.code === 'REVISION_CONFLICT') throw new Error('REVISION_CONFLICT. The step changed. Call read_step again and reconsider your edits using its new revision. No change was written and no automatic retry was attempted.');
      throw new Error(`${data.error?.code ?? 'SERVICE_ERROR'}. ${data.error?.message ?? 'The local service rejected this request.'}`);
    }
    return data as T;
  }
  /**
   * Tells Paso this outside agent's session is over, so its restore points close and its work can be undone at once.
   * Best effort and brief: Paso also ends a session that stops making requests.
   */
  async endSession() {
    if (!isOutside(this.config)) return;
    try {
      const origin = await this.origin();
      await fetch(`${origin}/api/client-session`, { method: 'DELETE', redirect: 'error', signal: AbortSignal.timeout(2_000), headers: this.headers() });
    } catch { /* Paso is closed, or slow: it ends the session on its own. */ }
  }
  readStep(target: Target) { return this.request<Envelope<Step>>(stepPath(target)); }
  async asset(projectId: string, path: string) {
    if (!/^assets\/[A-Za-z0-9_-]{1,128}\.[a-z0-9]+$/.test(path)) throw new Error('INVALID_ASSET. The step has an invalid asset reference.');
    const response = await fetch(`${await this.origin()}/api/projects/${projectId}/${path}`, {
      headers: this.headers(), redirect: 'error', signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error('IMAGE_UNAVAILABLE. A referenced Paso asset could not be read through the service.');
    const reader = response.body!.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.length;
        if (length > 50 * 1024 * 1024) throw new Error('IMAGE_UNAVAILABLE. An asset exceeds the 50 MiB render limit.');
        chunks.push(value);
      }
    } finally { await reader.cancel(); }
    return Buffer.concat(chunks).toString('base64');
  }
}
