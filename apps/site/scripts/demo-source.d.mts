export const demoRoot: URL;
export const publicDemoRoot: URL;
export const deckRoot: URL;
export function excalidrawVersion(): string;
export function demoSource(folder: string): Promise<string>;
export const publicAgentRoot: URL;
export const timelineRoot: URL;
export function agentSource(recordPath: string): Promise<string>;
