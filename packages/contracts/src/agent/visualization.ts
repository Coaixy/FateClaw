import type {
  VisualizationArtifact,
  VisualizationInput,
} from '../visualization/index.js';

export type VisualizationOperation = VisualizationInput & {
  toolCallId: string;
};
export interface VisualizationCommand {
  requestId: string;
  executionId: string;
  epoch: number;
  operation: VisualizationOperation;
}
export type VisualizationResult =
  | {
      ok: true;
      sessionId: string;
      artifact: VisualizationArtifact;
      createdAt: string;
    }
  | { ok: false; code: string; error: string };
export type VisualizationCaller = (
  operation: VisualizationOperation,
  signal?: AbortSignal,
) => Promise<VisualizationResult>;

export function isVisualizationCommand(
  value: unknown,
): value is VisualizationCommand {
  if (!value || typeof value !== 'object') return false;
  const request = value as VisualizationCommand;
  const identifier = (item: unknown) =>
    typeof item === 'string' && item.length > 0 && item.length <= 256;
  return (
    Number.isSafeInteger(request.epoch) &&
    request.epoch > 0 &&
    identifier(request.requestId) &&
    identifier(request.executionId) &&
    Boolean(request.operation) &&
    typeof request.operation === 'object' &&
    identifier(request.operation.toolCallId)
  );
}
