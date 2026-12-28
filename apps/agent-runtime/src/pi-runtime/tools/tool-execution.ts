import type { AgentToolResult } from '@earendil-works/pi-agent-core';

export function toolResponse<T extends { output: string }>(
  details: T,
): AgentToolResult<T> {
  return { content: [{ type: 'text', text: details.output }], details };
}
