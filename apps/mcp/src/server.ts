import { randomUUID } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { idSchema, LOOSE_PROJECT_ID, MAX_SPEAKER_NOTES_LENGTH, PREVIOUS_CAMERA, resolveStepCamera, type Formula, type Scene, type Project, type Step } from '@paso/shared';
import { BoardApi, isOutside, scenePath, stepPath, type Configuration, type Envelope } from './api.js';
import { addElements, updateElements, deleteElements, describeStep, type FormulaAssets } from './elements.js';
import { elementInput, elementPatch, revisionSchema, targetShape, type Target } from './input.js';
import { renderStep } from './image.js';

const textResult = (data: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(data) }] });
const notes = "Use speakerNotes when building an explanatory scene. Write plain-text talking points for this step, such as what changed, what to emphasize, or what to say next. The presenter sees them privately, and PowerPoint carries them in its speaker notes.";
const notesInput = z.string().max(MAX_SPEAKER_NOTES_LENGTH).describe(notes).optional();
const conventions = 'Canvas units are pixels. x increases right, y down. x/y is the top-left, not the center. Width/height are positive minimum sizes. Labels use the bundled Excalifont font and grow containers to fit without wrapping; use \\n for line breaks. IDs are stable and unique within a step. Straight arrows bind shape IDs and follow moved shapes. New shapes and arrows use artist roughness. Use update_step to fix titles or notes, or to set the presentation camera that zooms Present mode to one area of a step or keeps the previous step’s, and delete_step to remove unwanted steps. No raw Excalidraw properties are accepted.';
const stale = 'Pass the exact unquoted revision returned by read_step. On REVISION_CONFLICT read again and reconsider edits. Writes are atomic per step and never automatically retried.';

/** An outside agent's own instructions: it was started by the person in their harness, not by Paso, so it is told how to find its way. */
const outsideInstructions = `Paso is the person's local whiteboard app, open on this computer, with project > scenes > steps. Each step is a full independent snapshot, and every step change you make appears live in Paso. When the person speaks of what they have open ("this scene", "here", "the current step"), call get_open_board first. To find a project by its name, use list_projects, or pass projectName to create_scene. There is no tool to create or delete a project: if none fits, ask the person to create one in Paso, or use create_loose_diagram for a drawing that belongs to no project. The reserved project _loose holds loose diagrams, one scene each; it is never listed, so work in it only on a loose diagram you created or that get_open_board names, and only in that scene. Create scenes and steps, then add elements. Duplicate a step to build up an explanation without changing previous steps. Everything you change in one session can be undone by the person in one action. If a tool says PASO_NOT_RUNNING, ask the person to open Paso; if it says PROJECT_BUSY, another agent is working there, so wait and try again later.`;

export function createBoardMcp(source: BoardApi | Configuration) {
  const api = source instanceof BoardApi ? source : new BoardApi(source);
  const outside = isOutside(api.config);
  const server = new McpServer({ name: 'paso-board', version: '0.1.0' }, {
    instructions: outside
      ? `${outsideInstructions} ${conventions} ${notes} ${stale} Call get_step_image after drawing; if unavailable, inspect read_step layout and overlaps or ask the person to look in Paso.`
      : `Paso is a local whiteboard with project > scenes > steps. Each step is a full independent snapshot. List projects first. The reserved project _loose holds loose diagrams, one scene each; it is never listed, so work in it only when Paso names it, and only in the named scene. Create scenes and steps in an existing project, then add elements. Duplicate a step to build up an explanation without changing previous steps. ${conventions} ${notes} ${stale} Call get_step_image after drawing; if unavailable, inspect read_step layout and overlaps or ask for a visual check in Paso.`,
  });
  // Antigravity discovers MCP tools on demand unless a tool asks to be always loaded. Paso's agent there has no file
  // tool to read the schemas it would discover, so every board tool is loaded up front. Other clients ignore it.
  const _meta = { 'antigravity/alwaysLoad': true };
  function tool<Schema extends z.ZodRawShape>(name: string, description: string, inputSchema: Schema, readOnly: boolean, handler: (input: z.infer<z.ZodObject<Schema>>) => Promise<unknown>, destructive = false) {
    server.registerTool<z.ZodRawShape, z.ZodObject<Schema>>(name, { description, inputSchema: z.object(inputSchema).strict(), annotations: { readOnlyHint: readOnly, destructiveHint: destructive, idempotentHint: readOnly, openWorldHint: false }, _meta }, async (input) => {
      try { return textResult(await handler(input as z.infer<z.ZodObject<Schema>>)); }
      catch (error) { return { isError: true, content: [{ type: 'text', text: error instanceof Error ? error.message : 'BOARD_ERROR. The board operation failed. Read current state before retrying.' }] }; }
    });
  }
  tool('list_projects', 'List existing Paso projects. Invalid projects include a service error. There is no project creation or deletion tool.', {}, true, () => api.request('/api/projects'));
  tool('read_project', 'Read a project and its ordered scene documents with revisions. Scenes whose files are not valid are listed apart in unreadable, with the reason; they cannot be read or edited. Use read_scene to list a scene’s steps.', { projectId: idSchema }, true, async ({ projectId }) => ({
    ...await api.request<Envelope<Project>>(`/api/projects/${projectId}`),
    ...await api.request<{ scenes: Envelope<Scene>[] }>(scenePath(projectId)),
  }));
  tool('read_scene', 'Read a scene and its ordered steps, titles, element counts and step revisions. Use read_step before editing a step.', { projectId: idSchema, sceneId: idSchema }, true, async ({ projectId, sceneId }) => {
    const scene = await api.request<Envelope<Scene>>(scenePath(projectId, sceneId));
    const { steps } = await api.request<{ steps: Envelope<Step>[] }>(`${scenePath(projectId, sceneId)}/steps`);
    return { ...scene, steps: steps.map(({ document, revision }) => ({ stepId: document.id, title: document.title, revision, elementCount: document.elements.filter((element) => !element.isDeleted).length, ...(document.camera ? { camera: document.camera } : {}) })) };
  });
  tool('read_step', `Read a step’s current revision and simple layout with positions, sizes, labels, connections and potential overlaps. camera is the step's presentation camera when set; for camera "previous", keptCamera says what it shows: {fromStepId, x, y, width, height}, or null for the whole scene. ${conventions}`, targetShape, true, async (target) => {
    const { document, revision } = await api.readStep(target);
    const layout = describeStep(document, revision);
    if (document.camera !== PREVIOUS_CAMERA) return layout;
    // What the kept camera shows depends on the steps before this one, read now.
    const { steps } = await api.request<{ steps: Envelope<Step>[] }>(`${scenePath(target.projectId, target.sceneId)}/steps`);
    const ordered = steps.map((step) => step.document);
    const found = resolveStepCamera(ordered, ordered.findIndex((step) => step.id === document.id));
    return { ...layout, keptCamera: found ? { fromStepId: ordered[found.stepIndex].id, ...found.camera } : null };
  });
  if (outside) {
    // The person names things, not IDs: what they have open, and projects by name.
    tool('get_open_board', 'Say what the person has open in Paso right now: kind ("project" or "loose-diagram"), projectId, projectName, sceneId, sceneName, sceneNumber, stepCount, stepId, stepNumber and stepTitle, as far as something is open. Use it when the person says "this scene", "here" or "the current step". open is null when no board is open in Paso. It reads nothing else on the screen.', {}, true, () => api.request('/api/view'));
    tool('create_scene', 'Append an empty scene to an existing project, named by projectId or by projectName (the name the person sees in Paso). Then add steps with create_step. Optional id is project-wide unique. There is no tool to create a project: if no project has that name, ask the person to create it in Paso. On uncertain transport failure, read_project before retrying.', { projectId: idSchema.optional(), projectName: z.string().min(1).max(500).optional(), name: z.string().min(1).max(500), id: idSchema.optional() }, false, async ({ projectId, projectName, ...input }) => {
      if ((projectId === undefined) === (projectName === undefined)) throw new Error('INVALID_INPUT. Give either projectId or projectName.');
      const id = projectId ?? await projectByName(api, projectName!);
      return { projectId: id, ...await api.request<object>(scenePath(id), 'POST', input) };
    });
    tool('create_loose_diagram', 'Create a loose diagram: a drawing of its own, outside every project, with one empty step, as "New diagram" in Paso does. Returns projectId (always _loose), sceneId, stepId and the step revision; draw in that step with add_elements, and add steps with create_step or duplicate_step in that scene only. Use it when the person asks for a diagram that belongs to no project, or no project fits.', { name: z.string().min(1).max(500), id: idSchema.optional() }, false, async ({ name, id }) => {
      const scene = await api.request<Envelope<Scene>>(scenePath(LOOSE_PROJECT_ID), 'POST', { name, ...(id ? { id } : {}) });
      const step = await api.request<Envelope<Step>>(`${scenePath(LOOSE_PROJECT_ID, scene.document.id)}/steps`, 'POST', {});
      return { projectId: LOOSE_PROJECT_ID, sceneId: scene.document.id, name: scene.document.name, stepId: step.document.id, revision: step.revision };
    });
  } else {
    tool('create_scene', 'Append an empty scene to an existing project. Optional id is project-wide unique. The service appends safely under its project lock. On uncertain transport failure, read_project before retrying.', { projectId: idSchema, name: z.string().min(1).max(500), id: idSchema.optional() }, false, ({ projectId, ...input }) => api.request(scenePath(projectId), 'POST', input));
  }
  tool('create_step', `Append an empty full-snapshot step to a scene. Optional id is project-wide unique. Use duplicate_step instead to build on a previous drawing. On uncertain transport failure, read_scene before retrying. ${notes}`, { projectId: idSchema, sceneId: idSchema, id: idSchema.optional(), title: z.string().max(500).optional(), speakerNotes: notesInput }, false, ({ projectId, sceneId, ...input }) => api.request(`${scenePath(projectId, sceneId)}/steps`, 'POST', input));
  tool('duplicate_step', `Append a full copy to the same scene. Keep all element IDs, unknown properties and assets. Optional id is the NEW step ID, not an element ID. Optional title replaces the copied title. ${stale}`, { ...targetShape, revision: revisionSchema, id: idSchema.optional(), title: z.string().max(500).optional() }, false, ({ revision, id, title, ...target }) => api.request(`${stepPath(target)}/duplicate`, 'POST', { ...(id !== undefined ? { id } : {}), ...(title !== undefined ? { title } : {}) }, revision));
  const camera = z.object({ x: z.number().finite(), y: z.number().finite(), width: z.number().finite().positive(), height: z.number().finite().positive() }).strict();
  tool('update_step', `Change a step's title, speaker notes or presentation camera. Omitted fields stay unchanged. ${notes} A duplicated step keeps its source notes. Update them to match the new step. Use an empty string to clear them. camera is the part of the drawing Present mode zooms to on this step, as {x, y, width, height} in canvas units with x/y at the top-left: use it to focus the audience on one area, for example a detail that changes between two steps; the zoom animates smoothly from the previous step. Leave some margin around the area. camera: "previous" keeps the previous step's camera instead, live: Present mode does not move on reaching this step, and follows if that camera changes later. Use it for a run of steps that build up one area. It walks back through earlier steps that keep it too; a first step, or a previous step showing the whole scene, means the whole scene. A box and "previous" replace each other. camera: null removes either, and the step shows the whole scene again. It changes no element and is not visible while editing. ${stale}`, { ...targetShape, revision: revisionSchema, title: z.string().max(500).optional(), speakerNotes: notesInput, camera: z.union([camera, z.literal(PREVIOUS_CAMERA)]).nullable().optional() }, false, async ({ revision, title, speakerNotes, camera: framing, ...target }) => {
    if (title === undefined && speakerNotes === undefined && framing === undefined) throw new Error('INVALID_INPUT. Supply title, speakerNotes or camera.');
    const current = await api.readStep(target);
    if (current.revision !== revision) throw new Error('REVISION_CONFLICT. The step changed. Call read_step again. No change was written.');
    const next: Step = { ...current.document, ...(title !== undefined ? { title } : {}), ...(speakerNotes !== undefined ? { speakerNotes } : {}) };
    if (framing === null) delete next.camera; else if (framing !== undefined) next.camera = framing;
    return api.request(stepPath(target), 'PUT', next, revision);
  });
  tool('delete_step', `Delete a step and its snapshot. ${stale}`, { ...targetShape, revision: revisionSchema }, false, ({ revision, ...target }) => api.request(stepPath(target), 'DELETE', undefined, revision), true);
  async function edit(target: Target, revision: string, change: (step: Step, assets: FormulaAssets) => Step, inputs: { id: string; latex?: string }[] = []) {
    const current = await api.readStep(target);
    if (current.revision !== revision) throw new Error('REVISION_CONFLICT. The step changed. Call read_step again and reconsider your edits. No change was written.');
    const assets = new Map<string, Formula & { fileId: string; created: number }>();
    for (const { id, latex } of inputs) {
      if (latex === undefined || assets.has(id)) continue;
      const { width, height } = await api.request<Formula>('/api/formulas/render', 'POST', { latex });
      assets.set(id, { latex, width, height, fileId: randomUUID(), created: Date.now() });
    }
    const document = change(current.document, assets);
    const formulaFileIds = [...assets.values()].map(({ fileId }) => fileId);
    const path = stepPath(target);
    const saved = await (formulaFileIds.length
      ? api.request<Envelope<Step>>(`${path}/formulas`, 'PUT', { document, formulaFileIds }, revision)
      : api.request<Envelope<Step>>(path, 'PUT', document, revision));
    return describeStep(saved.document, saved.revision);
  }
  tool('add_elements', `Add up to 200 shapes, labels, text, formulas and straight arrows in one step write. Supply each new element’s id. A formula uses type formula, latex without math delimiters, x and y, and optional size (pixels per em, 12 to 96, default 36). Arrows use fromId and toId, which may refer to shapes added in the same batch, in any order. Shape defaults are 180×90 and fontSize 24. ${conventions} ${stale}`, { ...targetShape, revision: revisionSchema, elements: z.array(elementInput).min(1).max(200) }, false, ({ revision, elements, ...target }) => edit(target, revision, (step, assets) => addElements(step, elements, assets), elements.filter((element) => element.type === 'formula')));
  tool('update_elements', `Patch properties by element id. Omitted fields stay unchanged, including unknown Excalidraw data. Use label:null to remove a shape label. Text uses text; shape labels use label. Formulas use latex and size, plus x, y and opacity. Geometry edits also move bound labels and straight center-bound arrows. Rotated, locked, grouped, framed or complex bound elements must be edited in Paso. ${conventions} ${stale}`, { ...targetShape, revision: revisionSchema, elements: z.array(elementPatch).min(1).max(200) }, false, ({ revision, elements, ...target }) => edit(target, revision, (step, assets) => updateElements(step, elements, assets), elements));
  tool('delete_elements', `Delete only elements in this step, leaving tombstones. Deleting a shape also deletes its bound labels and connected arrows. Clean reciprocal bindings. Other steps stay unchanged. ${stale}`, { ...targetShape, revision: revisionSchema, ids: z.array(z.string().min(1).max(256)).min(1).max(200) }, false, ({ revision, ids, ...target }) => edit(target, revision, (step) => deleteElements(step, ids)), true);
  server.registerTool('get_step_image', {
    description: 'Get a PNG of the current step from the real local Excalidraw exporter, at most 2048 pixels on the longest side. The theme defaults to light. No Paso window is needed. Requires the host to configure PASO_MCP_BROWSER_EXECUTABLE with installed Chromium. No browser is downloaded. If unavailable, returns an error plus the read_step layout with positions and potential overlaps. Images and layout refer to the included revision, which may change later.',
    inputSchema: z.object({ ...targetShape, theme: z.enum(['light', 'dark']).default('light') }).strict(), annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, _meta,
  }, async ({ theme, ...target }) => {
    let current: Envelope<Step> | undefined;
    try {
      current = await api.readStep(target);
      const data = await renderStep(api, target.projectId, current.document, theme);
      return { content: [{ type: 'text', text: JSON.stringify({ revision: current.revision, stepId: current.document.id }) }, { type: 'image', data, mimeType: 'image/png' }] };
    } catch (error) {
      return { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: error instanceof Error ? error.message : 'IMAGE_UNAVAILABLE. Use read_step or open the step in Paso.', ...(current ? { layout: describeStep(current.document, current.revision) } : {}) }) }] };
    }
  });
  return server;
}

/** A project the person named: its exact name first, then the same name ignoring case, accents' encoding and spaces around it. */
async function projectByName(api: BoardApi, name: string) {
  const { projects } = await api.request<{ projects: Array<{ id: string; document?: { name: string } }> }>('/api/projects');
  const named = projects.filter((project): project is { id: string; document: { name: string } } => project.document !== undefined);
  const fold = (value: string) => value.normalize('NFC').trim().toLocaleLowerCase();
  let found = named.filter((project) => project.document.name === name);
  if (!found.length) found = named.filter((project) => fold(project.document.name) === fold(name));
  if (found.length === 1) return found[0].id;
  if (found.length > 1) throw new Error(`AMBIGUOUS_PROJECT. ${found.length} projects are named "${name}": ${found.map((project) => project.id).join(', ')}. Pass projectId instead.`);
  const names = named.slice(0, 30).map((project) => `"${project.document.name}"`).join(', ');
  throw new Error(`PROJECT_NOT_FOUND. No project is named "${name}". ${names ? `The projects are ${names}.` : 'There are no projects yet.'} There is no tool to create a project: ask the person to create it in Paso, or use create_loose_diagram.`);
}
