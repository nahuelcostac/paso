/**
 * Replays a recorded run (demo/ecg-tool-calls.json, agent/*-tool-calls.json) through the compiled board tools
 * (apps/mcp) into a temporary Paso service (apps/server), as the agent drew it. The render of the agent demo and the
 * tests use it. Run `pnpm build` first. Everything happens on 127.0.0.1, in a temporary folder that is removed after.
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const site = fileURLToPath(new URL('../', import.meta.url));
const root = join(site, '../..');

/**
 * The agent demo's four requests in each language of the page: the record each one replays, and the scene it ends
 * with. `id` names the run's drawings (public/agent/<id>/) and timeline (src/agent/timelines/<id>.json).
 */
export const agentRuns = [
  { id: 'scratch', scenario: 'scratch', lang: 'en', calls: 'demo/ecg-tool-calls.json', result: 'demo/ecg' },
  { id: 'steps', scenario: 'steps', lang: 'en', calls: 'agent/batteries-tool-calls.json', result: 'agent/batteries' },
  { id: 'file', scenario: 'file', lang: 'en', calls: 'agent/pack-tool-calls.json', result: 'agent/pack' },
  { id: 'image', scenario: 'image', lang: 'en', calls: 'agent/leads-tool-calls.json', result: 'agent/leads' },
  { id: 'scratch-es', scenario: 'scratch', lang: 'es', calls: 'demo/ecg-es-tool-calls.json', result: 'demo/ecg-es' },
  { id: 'steps-es', scenario: 'steps', lang: 'es', calls: 'agent/batteries-es-tool-calls.json', result: 'agent/batteries-es' },
  { id: 'file-es', scenario: 'file', lang: 'es', calls: 'agent/pack-es-tool-calls.json', result: 'agent/pack-es' },
  { id: 'image-es', scenario: 'image', lang: 'es', calls: 'agent/leads-es-tool-calls.json', result: 'agent/leads-es' },
];

export const readRecord = async (path) => JSON.parse(await readFile(join(site, path), 'utf8'));

/** A project as the service keeps it on disk: its scenes in order, each with its steps in order. */
export async function readProject(folder) {
  const read = async (path) => JSON.parse(await readFile(join(folder, path), 'utf8'));
  const project = await read('project.json');
  const scenes = [];
  for (const sceneId of project.sceneIds) {
    const scene = await read(`scenes/${sceneId}/scene.json`);
    scenes.push({ scene, steps: await Promise.all(scene.stepIds.map((id) => read(`scenes/${sceneId}/steps/${id}.json`))) });
  }
  return { project, scenes };
}

/**
 * Starts a service, makes the record's project (its `setup` request, or a copy of its `start` folder) and replays
 * every call. `after(index, folder)` runs after each call with the project's folder. Returns the folder and `close`.
 */
export async function replay(record, after = async () => {}) {
  const token = randomBytes(32).toString('base64url');
  const home = await mkdtemp(join(tmpdir(), 'paso-site-replay-'));
  const projectId = record.calls[0].arguments.projectId;
  const folder = join(home, 'projects', projectId);
  if (record.start) await cp(join(site, record.start), folder, { recursive: true });
  const service = spawn(process.execPath, [join(root, 'apps/server/dist/cli.js')], { cwd: home, stdio: ['ignore', 'pipe', 'pipe'], env: {
    PATH: process.env.PATH, PASO_PORT: '0', PASO_SESSION_TOKEN: token, PASO_DATA_DIR: join(home, 'projects'), PASO_RUNS_DIR: join(home, 'runs'),
    PASO_WORKSPACES_PATH: join(home, 'workspaces.json'), PASO_AGENT_SESSIONS_PATH: join(home, 'sessions'), PASO_AGENT_WORKDIR: join(home, 'workdir'),
    PASO_CLIENTS_PATH: join(home, 'clients.json'), PASO_DISCOVERY_FILE: join(home, 'service.json'),
  } });
  let client;
  const close = async () => {
    await client?.close();
    if (service.exitCode === null && service.signalCode === null) { const closed = once(service, 'exit'); service.kill('SIGTERM'); await closed; }
    await rm(home, { recursive: true, force: true });
  };
  try {
    let logs = '';
    const url = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`The service did not start: ${logs}`)), 10_000);
      service.stderr.on('data', (bytes) => { logs += bytes.toString(); });
      service.stdout.on('data', (bytes) => {
        logs += bytes.toString();
        const match = /Paso listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(logs);
        if (match) { clearTimeout(timer); resolve(match[1]); }
      });
    });
    if (record.setup) {
      const made = await fetch(`${url}${record.setup.path}`, { method: record.setup.method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(record.setup.body) });
      if (made.status !== 201) throw new Error(`The project was not made: ${made.status}`);
    }
    client = new Client({ name: 'paso-site-replay', version: '1.0.0' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(root, 'apps/mcp/dist/cli.js')], cwd: home, stderr: 'ignore',
      env: { PATH: process.env.PATH ?? '', PASO_SERVICE_URL: url, PASO_SESSION_TOKEN: token } }));
    const revisions = new Map();
    for (const [index, { tool, arguments: args, result }] of record.calls.entries()) {
      // Each write passes the revision an earlier call returned: here, the one this replay's own call returned.
      const sent = args.revision === undefined ? args : { ...args, revision: revisions.get(args.revision) ?? args.revision };
      const reply = await client.callTool({ name: tool, arguments: sent });
      const text = reply.content[0]?.text ?? '';
      if (reply.isError) throw new Error(`${tool} (call ${index + 1}): ${text}`);
      const revision = JSON.parse(text).revision;
      if (result.revision && revision) revisions.set(result.revision, revision);
      await after(index, folder);
    }
    return { folder, client, close };
  } catch (error) {
    await close();
    throw error;
  }
}
