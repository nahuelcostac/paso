import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { Project, Scene, Step } from '@paso/shared';

export type RecordedCall = { tool: string; arguments: Record<string, unknown> & { projectId: string; revision?: string }; result: { revision?: string } };
export type RunRecord = {
  description: string;
  setup?: { method: string; path: string; body: { id: string; name: string }; note: string };
  start?: string;
  revisions: string;
  calls: RecordedCall[];
};
export type AgentRun = { id: string; scenario: 'scratch' | 'steps' | 'file' | 'image'; lang: 'en' | 'es'; calls: string; result: string };
export const agentRuns: AgentRun[];
export function readRecord(path: string): Promise<RunRecord>;
export function readProject(folder: string): Promise<{ project: Project; scenes: Array<{ scene: Scene; steps: Step[] }> }>;
export function replay(record: RunRecord, after?: (index: number, folder: string) => Promise<void>): Promise<{ folder: string; client: Client; close: () => Promise<void> }>;
