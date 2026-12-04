import { ApiError } from './errors.js';

/** What an allowed request of an outside agent does: where, and whether it writes. */
export type ClientOperation = { write: boolean; projectId?: string; sceneId?: string; stepId?: string };

/**
 * The only routes an outside agent's credential may use: exactly what the board MCP tools call. Everything else is
 * refused before it runs, whatever the request carries: harnesses and the in-app agent's sessions, workspaces and the
 * folder explorer, credentials, restore points and undo, the event stream, and the project, scene, order and asset
 * changes no tool makes (creating, renaming or deleting a project; renaming, deleting, reordering or moving a scene;
 * reordering steps; uploading or deleting an asset).
 *
 * `parts` is the decoded path, split on `/`, as the server routes it.
 */
export function clientOperation(method: string | undefined, parts: string[]): ClientOperation {
  const refuse = () => new ApiError(403, 'OUT_OF_SCOPE', "This agent's credential can only use Paso's board tools.");
  if (parts[0] !== 'api') throw refuse();
  const route = parts.slice(1);
  const is = (...expected: string[]) => route.length === expected.length && expected.every((part, index) => part === '*' || part === route[index]);
  if (method === 'GET' && is('health')) return { write: false };
  // Formulas are measured before they are drawn; it reads and writes nothing.
  if (method === 'POST' && is('formulas', 'render')) return { write: false };
  if (method === 'GET' && is('view')) return { write: false };
  if (method === 'DELETE' && is('client-session')) return { write: false };
  if (route[0] !== 'projects') throw refuse();
  if (method === 'GET' && is('projects')) return { write: false };
  const [, projectId, , sceneId, , stepId] = route;
  if (method === 'GET' && is('projects', '*')) return { write: false, projectId };
  if (is('projects', '*', 'scenes')) {
    if (method === 'GET') return { write: false, projectId };
    if (method === 'POST') return { write: true, projectId };
  }
  if (method === 'GET' && is('projects', '*', 'scenes', '*')) return { write: false, projectId, sceneId };
  if (is('projects', '*', 'scenes', '*', 'steps')) {
    if (method === 'GET') return { write: false, projectId, sceneId };
    if (method === 'POST') return { write: true, projectId, sceneId };
  }
  if (is('projects', '*', 'scenes', '*', 'steps', '*')) {
    if (method === 'GET') return { write: false, projectId, sceneId, stepId };
    if (method === 'PUT' || method === 'DELETE') return { write: true, projectId, sceneId, stepId };
  }
  if (method === 'PUT' && is('projects', '*', 'scenes', '*', 'steps', '*', 'formulas')) return { write: true, projectId, sceneId, stepId };
  if (method === 'POST' && is('projects', '*', 'scenes', '*', 'steps', '*', 'duplicate')) return { write: true, projectId, sceneId, stepId };
  // Step images read the step's assets; nothing else of a project's files.
  if (method === 'GET' && is('projects', '*', 'assets', '*')) return { write: false, projectId };
  throw refuse();
}
