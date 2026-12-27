'use client';

import { AppShell } from '@/components/app-shell';
import { AiChatWorkspace } from './ai-chat-workspace';

// Hydrate the composer with the shell, before authentication and URL effects
// can switch the draft scope. The message history and sheets still load on demand.
export function AiChatEntry() {
  return (
    <AppShell letFate wide noPadding requireAuth={false}>
      <AiChatWorkspace />
    </AppShell>
  );
}
