import { readFileSync, unlinkSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { dataDirectory, type DataDirectoryOptions } from './data-directory.js';
import { writePrivate } from './private-file.js';

/**
 * How an outside agent's MCP server finds the running service, whose port changes on every launch of the desktop app.
 * The service writes `service.json` next to the projects directory while it runs, readable only by this user, and
 * removes it when it stops. It holds the address and the process ID, never a token: the agent's own credential is what
 * lets it in.
 */
export type Discovery = { schemaVersion: 1; url: string; pid: number; startedAt: string };

export const discoveryFileName = 'service.json';

/** `service.json` beside the projects directory `dataDir`. */
export function discoveryPath(dataDir: string) {
  return join(dirname(resolve(dataDir)), discoveryFileName);
}

/**
 * Where an MCP server started by an outside harness looks when it is told nothing: beside Paso's default projects
 * directory, as the desktop app and `pnpm dev` use it. The harness's environment has no `PASO_DATA_DIR`.
 */
export function defaultDiscoveryPath(options: Omit<DataDirectoryOptions, 'env'> & { env?: NodeJS.ProcessEnv } = {}) {
  const env = { ...(options.env ?? process.env) };
  delete env.PASO_DATA_DIR;
  return discoveryPath(dataDirectory({ ...options, env }));
}

/** Writes the file for this process. Returns a function that removes it, only while it is still this process's. */
export async function publishDiscovery(file: string, url: string) {
  const discovery: Discovery = { schemaVersion: 1, url, pid: process.pid, startedAt: new Date().toISOString() };
  await writePrivate(file, `${JSON.stringify(discovery, null, 2)}\n`);
  let removed = false;
  const remove = () => {
    if (removed) return;
    removed = true;
    process.off('exit', remove);
    try {
      // Another instance may have taken over the file since; leave its own.
      const current = JSON.parse(readFileSync(file, 'utf8')) as Partial<Discovery>;
      if (current.pid === discovery.pid && current.startedAt === discovery.startedAt) unlinkSync(file);
    } catch { /* gone already */ }
  };
  // Removed even when the process ends without closing the service, as long as Node runs its exit handlers.
  process.on('exit', remove);
  return remove;
}
