import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, posix, resolve, win32 } from 'node:path';

/**
 * Where Paso keeps its projects, as `dataDirectory` in apps/server/src/data-directory.ts decides it. It is repeated here
 * so the shipped MCP server needs nothing of the service's code; a test checks that both agree.
 */
export function dataDirectory({ platform = process.platform, env = process.env, home = homedir() }: { platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv; home?: string } = {}) {
  if (env.PASO_DATA_DIR !== undefined) return env.PASO_DATA_DIR;
  if (platform === 'win32') return win32.join(env.APPDATA ?? win32.join(home, 'AppData', 'Roaming'), 'Paso', 'projects');
  if (platform === 'darwin') return posix.join(home, 'Library', 'Application Support', 'Paso', 'projects');
  return posix.join(env.XDG_DATA_HOME ?? posix.join(home, '.local', 'share'), 'paso', 'projects');
}

/** The file a running Paso writes its address to: `PASO_DISCOVERY_FILE`, or `service.json` beside the projects folder. */
export function discoveryFile(env: NodeJS.ProcessEnv = process.env) {
  if (env.PASO_DISCOVERY_FILE) return resolve(env.PASO_DISCOVERY_FILE);
  return join(dirname(resolve(dataDirectory({ env }))), 'service.json');
}

export const notRunning = 'PASO_NOT_RUNNING. Open Paso to use its board tools. Paso is not running on this computer, so nothing was read or changed.';

/** Whether a process with this ID runs as this user. */
function alive(pid: number) {
  try { process.kill(pid, 0); return true; }
  // EPERM: a process of another user has that ID now. It is not this user's Paso.
  catch { return false; }
}

/**
 * The address of the running Paso, read fresh on every call, so the MCP server follows Paso across restarts and port
 * changes. A missing or unreadable file, or one left by a Paso that is no longer running, means Paso is closed.
 */
export async function discoverService(file: string): Promise<string> {
  let data: { url?: unknown; pid?: unknown };
  try { data = JSON.parse(await readFile(file, 'utf8')) as { url?: unknown; pid?: unknown }; }
  catch { throw new Error(notRunning); }
  if (typeof data.pid !== 'number' || !Number.isInteger(data.pid) || data.pid <= 0 || !alive(data.pid)) throw new Error(notRunning);
  return loopbackOrigin(data.url, 'The Paso service file has an invalid address. Restart Paso.');
}

/** An HTTP origin on this computer's loopback, with nothing else in it. */
export function loopbackOrigin(value: unknown, message: string) {
  let url: URL;
  try { url = new URL(String(value)); } catch { throw new Error(message); }
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error(message);
  }
  return url.origin;
}
