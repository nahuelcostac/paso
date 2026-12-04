import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Scenario } from './content';
import { TOOL_WORDS, boardAfter, callDuration, inlineParts, layerUrl, plan, runChanges, runMeta, toolDetail, toolLabel, undoLines, type Board, type Timeline } from './run';

const step = (id: string, layers: string[] = []) => ({ id, title: id, paper: '#ffffff', camera: null, layers, text: '' });
const board = (...ids: string[]): Board => ({ scene: 'Scene', steps: ids.map((id) => step(id, [`agent/x/${id}`])) });
const fromScratch: Timeline = {
  id: 'x', source: '', content: [0, 0, 100, 100], anchor: [-40, -40, 140, 140], start: { scene: null, steps: [] },
  calls: [
    { tool: 'create_scene', weight: 40, board: { scene: 'Scene', steps: [] } },
    { tool: 'create_step', stepId: 'a', weight: 80, board: { scene: 'Scene', steps: [step('a')] } },
    { tool: 'add_elements', stepId: 'a', count: 3, weight: 2000, board: board('a') },
    { tool: 'update_step', stepId: 'a', weight: 150 },
    { tool: 'duplicate_step', stepId: 'b', weight: 150, board: board('a', 'b') },
  ],
};
const scenario = (script: Scenario['script']): Scenario => ({ id: 'scratch', label: '', request: '', attachments: [], target: null, script });

describe('a recorded run', () => {
  it('plays the script, its words and calls in order', () => {
    const beats = plan(scenario([{ say: 'One' }, { calls: 2 }, { say: 'Two' }, { calls: 3 }, { say: 'Done' }]), fromScratch);
    expect(beats.map((beat) => beat.kind === 'say' ? beat.text : beat.index)).toEqual(['One', 0, 1, 'Two', 2, 3, 4, 'Done']);
  });

  it('refuses a script that plays more or fewer calls than the record', () => {
    expect(() => plan(scenario([{ calls: 4 }]), fromScratch)).toThrow('plays 4 of 5');
    expect(() => plan(scenario([{ calls: 6 }]), fromScratch)).toThrow('more calls');
  });

  it('gives a big batch of elements longer than a read, within bounds', () => {
    expect(callDuration({ tool: 'read_scene', weight: 40 })).toBe(450);
    expect(callDuration({ tool: 'add_elements', weight: 8000 })).toBe(850);
    expect(callDuration({ tool: 'add_elements', weight: 100_000 })).toBe(1800);
  });

  it('knows the board after any number of calls, and the board it started from', () => {
    expect(boardAfter(fromScratch, 0)).toBe(fromScratch.start);
    expect(boardAfter(fromScratch, 3)).toBe(fromScratch.calls[2].board);
    // A call that changes nothing on the board keeps the one before.
    expect(boardAfter(fromScratch, 4)).toBe(fromScratch.calls[2].board);
    expect(boardAfter(fromScratch, 99).steps.map((item) => item.id)).toEqual(['a', 'b']);
  });

  it('counts its changes as the app does: scenes made, and steps made or changed', () => {
    expect(runChanges(fromScratch, 0).total).toBe(0);
    expect(runChanges(fromScratch, 3)).toEqual({ scenes: 1, created: 1, modified: 0, total: 2 });
    expect(runChanges(fromScratch, 5)).toEqual({ scenes: 1, created: 2, modified: 0, total: 3 });
    const onExisting: Timeline = { ...fromScratch, start: board('a', 'b', 'c'), calls: [
      { tool: 'read_step', stepId: 'a', weight: 10 },
      { tool: 'add_elements', stepId: 'a', count: 1, weight: 10, board: board('a', 'b', 'c') },
      { tool: 'add_elements', stepId: 'c', count: 1, weight: 10, board: board('a', 'b', 'c') },
    ] };
    expect(runChanges(onExisting, 3)).toEqual({ scenes: 0, created: 0, modified: 2, total: 2 });
    expect(undoLines(onExisting, 3)).toEqual(['2 steps get back their previous content, title and notes.']);
    expect(undoLines(fromScratch, 5)).toEqual(['2 steps the agent created are deleted.', 'A scene the agent created is deleted.']);
  });

  it('ends with the meta line of the app', () => {
    const at = new Date(2026, 11, 4, 9, 5);
    expect(runMeta(9, at, 'done')).toBe('09:05 · 9 changes');
    expect(runMeta(1, at, 'stopped')).toBe('Stopped · 09:05 · 1 change');
    expect(runMeta(0, at, 'stopped')).toBe('Stopped · 09:05 · No changes');
    expect(runMeta(6, at, 'undone')).toBe('09:05 · Undone');
  });
});

describe('the chat', () => {
  it("names the tools in the app's words", () => {
    const panel = readFileSync(join(import.meta.dirname, '../../../web/src/components/AgentPanel.tsx'), 'utf8');
    const words = panel.slice(panel.indexOf('const TOOL_WORDS'), panel.indexOf('};', panel.indexOf('const TOOL_WORDS')));
    const lines = words.split('\n').filter((line) => /^\s+\w+: \[/.test(line));
    expect(lines).toHaveLength(Object.keys(TOOL_WORDS).length);
    for (const [tool, [running, done]] of Object.entries(TOOL_WORDS)) {
      const line = lines.find((candidate) => candidate.trim().startsWith(`${tool}: [`));
      expect(line, tool).toBeDefined();
      expect(line).toContain(running);
      expect(line).toContain(done);
    }
    expect(toolLabel('add_elements', true)).toBe('Changing the step');
    expect(toolLabel('create_scene', false)).toBe('Created a scene');
  });

  it('shows the tool and what it sent', () => {
    expect(toolDetail({ tool: 'add_elements', count: 7, weight: 0 })).toBe('add_elements · 7 elements');
    expect(toolDetail({ tool: 'update_elements', count: 1, weight: 0 })).toBe('update_elements · 1 change');
    expect(toolDetail({ tool: 'delete_elements', count: 5, weight: 0 })).toBe('delete_elements · 5 removed');
    expect(toolDetail({ tool: 'create_step', weight: 0 })).toBe('create_step');
  });

  it("keeps the agent's bold and code, and the rest as text", () => {
    expect(inlineParts('Done: **8 steps** with `add_elements`.')).toEqual([
      { kind: 'text', text: 'Done: ' }, { kind: 'strong', text: '8 steps' }, { kind: 'text', text: ' with ' }, { kind: 'code', text: 'add_elements' }, { kind: 'text', text: '.' },
    ]);
  });

  it('reads drawings from the site, in the theme on screen', () => {
    expect(layerUrl('/paso/', 'agent/scratch/03', 'dark')).toBe('/paso/agent/scratch/03.dark.svg');
    expect(layerUrl('/paso/', 'demo/batteries/b1-cell', 'light')).toBe('/paso/demo/batteries/b1-cell.light.svg');
  });
});
