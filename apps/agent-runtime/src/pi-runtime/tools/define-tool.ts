// Keep the SDK's type inference without importing its CLI or file session code.
import type { defineTool as sdkDefineTool } from '@earendil-works/pi-coding-agent';
export const defineTool = ((tool: unknown) => tool) as typeof sdkDefineTool;
