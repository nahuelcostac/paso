/**
 * Common interface for in-app agent harnesses (Claude Code, Codex, agy).
 *
 * A harness adapter runs ONE turn: one user message in, a stream of normalized events out.
 * Sessions, concurrency, cancellation bookkeeping and resume live in `sessions.ts`, so an
 * adapter only translates between this interface and one CLI. Nothing in these types is
 * specific to a particular CLI: `resumeToken` is opaque and tool names are Paso board tools.
 */
import type { AttachmentRef, DocumentInput, DocumentMediaType, ImageInput, StepAttachmentRef } from './attachments.js';

export type { AttachmentRef, DocumentInput, DocumentMediaType, ImageInput, StepAttachmentRef };
export const harnessIds = ['claude', 'codex', 'agy'] as const;
export type HarnessId = typeof harnessIds[number];

/**
 * How hard the model thinks, per harness, in the harness's own words. A message may pick one; without it the harness
 * uses its default. A harness with no levels does not offer the choice.
 */
export const effortLevels: Record<HarnessId, readonly string[]> = {
  claude: ['low', 'medium', 'high', 'xhigh', 'max'],
  codex: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
  agy: ['low', 'medium', 'high', 'xhigh', 'max'],
};

/** Which board step a tool call touches, when the call says so. IDs are service IDs. */
export type ToolTarget = { projectId?: string; sceneId?: string; stepId?: string };

export type FailureCode =
  | 'not_installed' // The executable is missing.
  | 'signed_out' // The user's own login is missing or expired.
  | 'quota' // Subscription limit reached.
  | 'model_unavailable' // The requested model cannot be used with this account.
  | 'unsupported_version' // The installed CLI rejected a required option.
  | 'unsafe_configuration' // The harness exposed something beyond the board tools; the run was stopped.
  | 'board_unavailable' // The Paso board tools did not start.
  | 'timeout' // No output for too long, or the run exceeded its maximum duration.
  | 'crashed' // The process ended without finishing the turn.
  | 'protocol' // Output that cannot be understood.
  | 'blocked' // A run hook refused to start the run.
  | 'harness_error'; // Any other error reported by the harness.

/** Events an adapter emits for one turn. Exactly one `finished` or `failed` ends the stream. */
export type AgentEvent =
  /** Added by Paso when a run is accepted, before the harness starts. Adapters never emit it. */
  | { type: 'started' }
  /** The person's message, added by Paso right after `started`, so every window and the history show it. Adapters never emit it. */
  | { type: 'message'; text: string; attachments?: AttachmentRef[] }
  /** The harness identified its conversation. Store `resumeToken` to continue the session later. */
  | { type: 'session'; resumeToken: string; model?: string }
  /** Incremental assistant text. A later `text` event repeats the complete block. */
  | { type: 'text_delta'; text: string }
  /** A complete assistant text block. */
  | { type: 'text'; text: string }
  /** The agent called a board tool. Arguments are never forwarded, only the target. */
  | { type: 'tool_use'; id: string; tool: string; readOnly: boolean; target?: ToolTarget }
  | { type: 'tool_result'; id: string; ok: boolean }
  | { type: 'finished'; reason: 'completed' | 'cancelled' }
  | { type: 'failed'; code: FailureCode; message: string };

/** A step a message is about, as the harness receives it. */
export type TurnStep = { sceneId: string; stepId: string };

export type AgentRunRequest = {
  /** Absolute path of the executable, as resolved by harness detection. */
  executable: string;
  /** Neutral, empty directory the process runs in. */
  workDir: string;
  /** The user's text. It reaches the harness only as message content. */
  text: string;
  /**
   * Images attached to this message, as base64 in memory. They reach the harness only as image content of the
   * message, never as a path. Only sent to an adapter with `acceptsImages`.
   */
  images?: ImageInput[];
  /**
   * Documents attached to this message, in memory: a PDF as base64, Markdown or text as its text. They reach the
   * harness only as content of the message, never as a path. Only types in the adapter's `documentTypes` are sent.
   */
  documents?: DocumentInput[];
  /** Continue an earlier conversation. */
  resumeToken?: string;
  /** Passed only when set. Otherwise the CLI's own default applies. */
  model?: string;
  /** One of the harness's `effortLevels`, passed only when set. */
  effort?: string;
  /**
   * Where the turn works, in service IDs. `steps` are the steps the person attached to this message: the instructions
   * ask the model to work on them with the board tools. Only IDs; no file path or content.
   */
  context: { projectId: string; sceneId?: string; steps?: TurnStep[] };
  board: {
    /** Loopback origin of this service. */
    serviceUrl: string;
    /** The service token. Adapters must hand it over through the environment, never argv or files. */
    sessionToken: string;
    /** How to start the Paso MCP server. */
    mcp: { command: string; args: string[]; browserExecutable?: string; electronRunAsNode?: boolean };
  };
  limits: { idleTimeoutMs: number; maxRunMs: number };
};

export interface HarnessAdapter {
  readonly id: HarnessId;
  /** Whether the harness can take images as message content. Without it, a message with images is refused before it is sent. */
  readonly acceptsImages?: boolean;
  /**
   * The document types the harness takes as message content, as it is. A message with any other document is refused
   * before it is sent: Paso never converts a document into something the harness takes.
   */
  readonly documentTypes?: readonly DocumentMediaType[];
  /** The text of a failure the service reports itself (not installed, signed out...), in this harness's name. */
  readonly failureMessage?: (code: FailureCode) => string;
  /**
   * Runs one turn and yields events. Never throws. Aborting `signal` stops the whole process
   * tree and ends the stream with `finished` (reason `cancelled`).
   */
  run(request: AgentRunRequest, signal: AbortSignal): AsyncIterable<AgentEvent>;
  /**
   * Deletes the harness's own copy of a conversation (its transcript), when the person deletes it in Paso. Best
   * effort: it only ever removes files named after this resume token, in the harness's folder for `workDir`.
   */
  forget?(resumeToken: string, workDir: string): Promise<void>;
}

/** What a run hook sees. Restore points (AG-03, connected by IN-04) attach here. */
export type AgentRunContext = {
  sessionId: string;
  runId: string;
  harness: HarnessId;
  projectId: string;
  sceneId?: string;
};
export type AgentRunOutcome = { status: 'completed' | 'cancelled' | 'failed'; failure?: FailureCode };
export type AgentRunHooks = {
  /**
   * Called once before a run starts the harness, after the run was accepted. If it throws, the
   * run does not start and ends with a `failed` event of code `blocked`.
   */
  beforeRun?(context: AgentRunContext): Promise<void> | void;
  /**
   * Called once after the run has ended, whatever the outcome, and after its terminal event was
   * emitted. Errors are ignored: a finished run cannot be failed afterwards.
   */
  afterRun?(context: AgentRunContext, outcome: AgentRunOutcome): Promise<void> | void;
};
