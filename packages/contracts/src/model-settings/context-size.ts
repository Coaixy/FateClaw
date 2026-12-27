import type { ModelPiApiDto } from './index.js';

type Envelope = {
  systemPrompt?: string;
  messages: readonly {
    role: string;
    content: unknown;
    sections?: Record<string, string | null>;
    toolsAdded?: readonly unknown[];
    toolsRemoved?: readonly unknown[];
    toolName?: string;
    toolCallId?: string;
  }[];
  tools?: readonly unknown[];
};
const overhead: Record<
  ModelPiApiDto,
  { base: number; message: number; tool: number; factor: number }
> = {
  'openai-completions': { base: 80, message: 8, tool: 14, factor: 1.13 },
  'openai-responses': { base: 96, message: 12, tool: 18, factor: 1.15 },
  'anthropic-messages': { base: 208, message: 12, tool: 22, factor: 1.22 },
  'google-generative-ai': { base: 112, message: 10, tool: 16, factor: 1.2 },
};
// Estimates are fallible. Use only provider-bound fields when fitting a window.
// Account for schema declarations, tool call arguments, roles and CJK text;
// provider receipts remain the only source of settled usage.
export function measureContext(context: Envelope) {
  let units = 0,
    bytes = 0,
    tools = 0,
    images = 0;
  function add(text?: string) {
    if (!text) return;
    for (const char of text) {
      const c = char.codePointAt(0)!;
      bytes += c < 128 ? 1 : c < 2048 ? 2 : c < 65536 ? 3 : 4;
      if (c >= 128)
        units += c > 65535 ? 3 : c >= 0x3400 && c <= 0x9fff ? 1.12 : 1.5;
      else if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) units += 0.3;
      else if (c >= 48 && c <= 57) units += 0.4;
      else if (c === 32) units += 0.22;
      else units += 0.72;
    }
  }
  function declare(list?: readonly unknown[]) {
    for (const definition of list ?? []) {
      tools++;
      add(JSON.stringify(definition));
    }
  }
  add(context.systemPrompt);
  declare(context.tools);
  for (const msg of context.messages) {
    add(msg.toolName);
    add(msg.toolCallId);
    for (const section of Object.values(msg.sections ?? {}))
      if (section) add(section);
    declare(msg.toolsAdded);
    declare(msg.toolsRemoved);
    if (typeof msg.content === 'string') {
      add(msg.content);
      continue;
    }
    if (!Array.isArray(msg.content)) {
      add(JSON.stringify(msg.content));
      continue;
    }
    for (const part of msg.content) {
      switch (part?.type) {
        case 'text':
          add(part.text);
          break;
        case 'thinking':
          add(part.thinking);
          add(part.thinkingSignature);
          break;
        case 'toolCall':
          add(part.name);
          add(part.id);
          add(JSON.stringify(part.arguments));
          add(part.namespace);
          add(part.thoughtSignature);
          break;
        case 'image':
          images += Math.max(1024, Math.ceil((part.data?.length ?? 0) / 3));
          break;
        default:
          add(JSON.stringify(part));
      }
    }
  }
  return { units, bytes, images, tools, messages: context.messages.length };
}
export function contextBudget(
  size: ReturnType<typeof measureContext>,
  api: ModelPiApiDto,
) {
  const profile = overhead[api] ?? overhead['anthropic-messages'];
  const envelope =
    profile.base + profile.message * size.messages + profile.tool * size.tools;
  const estimatedInput =
    Math.ceil(size.units * profile.factor) + envelope + size.images;
  const reserveInput = Math.max(
    estimatedInput,
    size.bytes + size.images + 256 + 16 * size.messages + 32 * size.tools,
  );
  return { estimatedInput, reserveInput };
}
