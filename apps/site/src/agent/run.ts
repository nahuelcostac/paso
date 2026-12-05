import type { Lang } from '../i18n';
import type { Scenario } from './content';

type Bounds = [number, number, number, number];

/** A step on the demo's board: what Present shows of it, and the drawings that make it, bottom to top, as paths under the site's base without the theme. */
export type BoardStep = { id: string; title: string; paper: string; camera: Camera | null; layers: string[]; text: string };
/** The part of the scene Present zooms to on a step, in canvas units. */
export type Camera = { x: number; y: number; width: number; height: number };
/** The board: the scene the run works on (null while the project has none) and its steps in order. */
export type Board = { scene: string | null; steps: BoardStep[] };
/** One recorded tool call: the tool, the step it names, how many elements or IDs it sent, how big its arguments were, and the board after it when it changed. */
export type TimelineCall = { tool: string; stepId?: string; count?: number; weight: number; board?: Board };
/** A recorded run, as scripts/render-agent-demo.mjs wrote it. */
export type Timeline = { id: string; source: string; content: Bounds | null; anchor: Bounds | null; start: Board; calls: TimelineCall[] };

/** What the run does, in order: the agent's words, and the tool calls with how long each one takes. */
export type Beat = { kind: 'say'; text: string } | { kind: 'call'; index: number; call: TimelineCall; duration: number };

/** Reads that change nothing, as the app marks them. */
export const READ_TOOLS = new Set(['list_projects', 'read_project', 'read_scene', 'read_step', 'get_step_image']);

/** The app's words for each tool (`TOOL_WORDS` in apps/web/src/components/AgentPanel.tsx). */
export const TOOL_WORDS: Record<string, [running: string, done: string]> = {
  list_projects: ['Reading the projects', 'Read the projects'],
  read_project: ['Reading the project', 'Read the project'],
  read_scene: ['Reading the scene', 'Read the scene'],
  read_step: ['Reading the step', 'Read the step'],
  get_step_image: ['Looking at the step', 'Looked at the step'],
  create_scene: ['Creating a scene', 'Created a scene'],
  create_step: ['Creating the step', 'Created the step'],
  duplicate_step: ['Duplicating a step', 'Duplicated a step'],
  update_step: ["Changing the step's details", "Changed the step's details"],
  delete_step: ['Deleting the step', 'Deleted the step'],
  add_elements: ['Changing the step', 'Changed the step'],
  update_elements: ['Changing the step', 'Changed the step'],
  delete_elements: ['Changing the step', 'Changed the step'],
};

/** The same words in Spanish, for the page in Spanish (the app itself is in English). */
export const TOOL_WORDS_ES: Record<string, [running: string, done: string]> = {
  list_projects: ['Leyendo los proyectos', 'Ha leído los proyectos'],
  read_project: ['Leyendo el proyecto', 'Ha leído el proyecto'],
  read_scene: ['Leyendo la escena', 'Ha leído la escena'],
  read_step: ['Leyendo el paso', 'Ha leído el paso'],
  get_step_image: ['Mirando el paso', 'Ha mirado el paso'],
  create_scene: ['Creando una escena', 'Ha creado una escena'],
  create_step: ['Creando el paso', 'Ha creado el paso'],
  duplicate_step: ['Duplicando un paso', 'Ha duplicado un paso'],
  update_step: ['Cambiando los detalles del paso', 'Ha cambiado los detalles del paso'],
  delete_step: ['Borrando el paso', 'Ha borrado el paso'],
  add_elements: ['Cambiando el paso', 'Ha cambiado el paso'],
  update_elements: ['Cambiando el paso', 'Ha cambiado el paso'],
  delete_elements: ['Cambiando el paso', 'Ha cambiado el paso'],
};

export const toolLabel = (tool: string, running: boolean, lang: Lang = 'en') => lang === 'es'
  ? (TOOL_WORDS_ES[tool] ?? ['Usando una herramienta', 'Ha usado una herramienta'])[running ? 0 : 1]
  : (TOOL_WORDS[tool] ?? ['Using a tool', 'Used a tool'])[running ? 0 : 1];

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The detail after a tool's label: its name, and what it sent. */
export function toolDetail(call: TimelineCall, lang: Lang = 'en') {
  const n = call.count;
  const es = lang === 'es';
  const what = n === undefined ? ''
    : call.tool === 'delete_elements' ? (es ? plural(n, 'borrado', 'borrados') : `${n} removed`)
    : call.tool === 'update_elements' ? (es ? plural(n, 'cambio', 'cambios') : plural(n, 'change', 'changes'))
    : es ? plural(n, 'elemento', 'elementos') : plural(n, 'element', 'elements');
  return what ? `${call.tool} · ${what}` : call.tool;
}

/**
 * How long a call runs before its change lands. A real agent spends most of a call writing its arguments, so a big
 * batch of elements takes longer than a read. Shorter than a real run, so the demo stays watchable.
 */
export const callDuration = (call: TimelineCall) => Math.round(Math.min(1800, Math.max(450, 350 + call.weight / 16)));
/** How fast the agent's words appear, in milliseconds per character. */
export const TYPE_SPEED = 14;
/** The pause before the agent first answers, and between two calls. */
export const THINK = 900;
export const GAP = 160;

/** The run as beats. Throws if the script plays more or fewer calls than the record has. */
export function plan(scenario: Scenario, timeline: Timeline): Beat[] {
  const beats: Beat[] = [];
  let next = 0;
  for (const entry of scenario.script) {
    if ('say' in entry) { beats.push({ kind: 'say', text: entry.say }); continue; }
    for (let k = 0; k < entry.calls; k += 1, next += 1) {
      const call = timeline.calls[next];
      if (!call) throw new Error(`${scenario.id}: the script plays more calls than the record has`);
      beats.push({ kind: 'call', index: next, call, duration: callDuration(call) });
    }
  }
  if (next !== timeline.calls.length) throw new Error(`${scenario.id}: the script plays ${next} of ${timeline.calls.length} calls`);
  return beats;
}

/** How long the whole run takes when played at the demo's pace. */
export const runLength = (beats: Beat[]) => THINK + beats.reduce((total, beat) => total + (beat.kind === 'say' ? beat.text.length * TYPE_SPEED + GAP : beat.duration + GAP), 0);

/** The board once the first `played` calls have landed. */
export function boardAfter(timeline: Timeline, played: number): Board {
  for (let index = Math.min(played, timeline.calls.length) - 1; index >= 0; index -= 1) {
    const board = timeline.calls[index].board;
    if (board) return board;
  }
  return timeline.start;
}

/** What the first `played` calls changed, counted as the app counts a run: scenes made, and steps made or changed. */
export function runChanges(timeline: Timeline, played: number) {
  const before = new Set(timeline.start.steps.map((step) => step.id));
  const scenes = timeline.calls.slice(0, played).filter((call) => call.tool === 'create_scene').length;
  const created = new Set<string>();
  const modified = new Set<string>();
  for (const call of timeline.calls.slice(0, played)) {
    if (READ_TOOLS.has(call.tool) || !call.stepId) continue;
    (before.has(call.stepId) ? modified : created).add(call.stepId);
  }
  return { scenes, created: created.size, modified: modified.size, total: scenes + created.size + modified.size };
}

/** What “Undo run” will do, in the undo dialog's words. */
export function undoLines(timeline: Timeline, played: number, lang: Lang = 'en') {
  const { scenes, created, modified } = runChanges(timeline, played);
  const lines: string[] = [];
  if (lang === 'es') {
    if (modified) lines.push(modified === 1 ? 'Un paso recupera su contenido, título y notas anteriores.' : `${modified} pasos recuperan su contenido, título y notas anteriores.`);
    if (created) lines.push(created === 1 ? 'Se borra un paso que creó el agente.' : `Se borran ${created} pasos que creó el agente.`);
    if (scenes) lines.push(scenes === 1 ? 'Se borra una escena que creó el agente.' : `Se borran ${scenes} escenas que creó el agente.`);
    return lines;
  }
  if (modified) lines.push(modified === 1 ? 'One step gets back its previous content, title and notes.' : `${modified} steps get back their previous content, title and notes.`);
  if (created) lines.push(created === 1 ? 'A step the agent created is deleted.' : `${created} steps the agent created are deleted.`);
  if (scenes) lines.push(scenes === 1 ? 'A scene the agent created is deleted.' : `${scenes} scenes the agent created are deleted.`);
  return lines;
}

/** The meta line under a finished run: “Stopped · 14:05 · 9 changes”. */
export function runMeta(changes: number, time: Date, state: 'done' | 'stopped' | 'undone', lang: Lang = 'en') {
  const clock = `${String(time.getHours()).padStart(2, '0')}:${String(time.getMinutes()).padStart(2, '0')}`;
  const [stopped, none, undone, one, many] = lang === 'es' ? ['Detenido', 'Sin cambios', 'Deshecho', 'cambio', 'cambios'] : ['Stopped', 'No changes', 'Undone', 'change', 'changes'];
  return [state === 'stopped' ? stopped : undefined, clock, changes === 0 ? none : state === 'undone' ? undone : plural(changes, one, many)].filter(Boolean).join(' · ');
}

/** The URL of one drawing of a layer, in a theme. */
export const layerUrl = (base: string, layer: string, theme: 'light' | 'dark') => `${base}${layer}.${theme}.svg`;

/** The agent's Markdown, as the app shows it: bold and inline code kept, everything else plain text. */
export function inlineParts(text: string): Array<{ kind: 'text' | 'strong' | 'code'; text: string }> {
  return text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g).filter(Boolean).map((part) => part.startsWith('**') && part.endsWith('**') && part.length > 4 ? { kind: 'strong', text: part.slice(2, -2) }
    : part.startsWith('`') && part.endsWith('`') && part.length > 2 ? { kind: 'code', text: part.slice(1, -1) } : { kind: 'text', text: part });
}
