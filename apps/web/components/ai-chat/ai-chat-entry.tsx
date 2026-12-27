'use client';

import { AppShell } from '@/components/app-shell';
import { AiChatWorkspace } from './ai-chat-workspace';

export function AiChatEntry() {
  return (
    <AppShell letFate wide noPadding requireAuth={false}>
      <AiChatWorkspace />
    </AppShell>
  );
}
