import type { defineTool as sdkDefineTool } from '@earendil-works/pi-coding-agent';
export const defineTool = ((tool: unknown) => tool) as typeof sdkDefineTool;
