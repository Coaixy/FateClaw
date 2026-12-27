import {
  createSyntheticSourceInfo,
  type AgentSession,
  type Extension,
  type SessionBeforeCompactEvent,
} from '@earendil-works/pi-coding-agent';
import {
  readMetadata,
  withMetadata,
  type ContextMessages,
} from './memory-context.js';
/** Reduces memory tool results to references so no legacy body reaches the summarizer. */
function sanitizeForCompaction(messages: ContextMessages): ContextMessages {
  return messages.map((message) => {
    const metadata = readMetadata(message);
    return metadata ? withMetadata(message, metadata) : message;
  });
}

export function createManagedMemoryCompactionExtension(): Extension {
  const path = 'fateclaw:memory-compaction';
  const extension: Extension = {
    path,
    resolvedPath: path,
    sourceInfo: createSyntheticSourceInfo(path, {
      source: 'fateclaw-managed-memory',
      baseDir: process.cwd(),
    }),
    handlers: new Map(),
    tools: new Map(),
    messageRenderers: new Map(),
    commands: new Map(),
    flags: new Map(),
    shortcuts: new Map(),
  };
  extension.handlers.set('session_before_compact', [
    async (event) => {
      const { preparation } = event as SessionBeforeCompactEvent;
      try {
        // Replace only transient preparation arrays; the default compactor owns the summary.
        const messages = sanitizeForCompaction(preparation.messagesToSummarize);
        const prefix = sanitizeForCompaction(preparation.turnPrefixMessages);
        preparation.messagesToSummarize = messages;
        preparation.turnPrefixMessages = prefix;
        return undefined;
      } catch {
        // Pi swallows handler errors, so an unsanitized summary must be refused explicitly.
        return { cancel: true };
      }
    },
  ]);
  return extension;
}
