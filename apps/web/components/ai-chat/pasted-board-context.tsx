'use client';

import { ChevronDown, ClipboardList } from 'lucide-react';
import type { Message } from '@/features/chat/api';
import { parseToolContext } from '@/features/chat/utils/tool-context';
import { useI18n } from '@/lib/i18n';

const prefix = 'user-pasted-board::';

// Only the owner's workspace opts into this renderer. The original text is
// attached to the saved turn, even when the question is a separate message.
export function renderPastedBoardContext(message: Message) {
  if (!message.tool_context?.includes(prefix)) return null;
  const entry = parseToolContext(message.tool_context).find(
    (item) => typeof item.skill === 'string' && item.skill.startsWith(prefix),
  );
  if (!entry) return null;
  const data = entry.artifactData;
  const content =
    data &&
    typeof data === 'object' &&
    'content' in data &&
    typeof data.content === 'string'
      ? data.content
      : entry.output;
  if (typeof content !== 'string' || !content.trim()) return null;
  const category = entry.skill.slice(prefix.length).trim();
  return <PastedBoardDetails category={category} content={content} />;
}

function PastedBoardDetails({
  category,
  content,
}: {
  category: string;
  content: string;
}) {
  const { t } = useI18n();
  return (
    <details className="group mb-3 w-full min-w-0 rounded-2xl border border-hairline bg-surface-soft text-ink">
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 px-4 py-2 text-sm [&::-webkit-details-marker]:hidden">
        <ClipboardList size={17} aria-hidden className="shrink-0 text-muted" />
        <span className="flex-1 [overflow-wrap:anywhere]">
          {t('aiChat.pastedBoard.contentLabel')}
          {category && ' · ' + category}
        </span>
        <ChevronDown
          size={16}
          aria-hidden
          className="shrink-0 text-muted group-open:rotate-180"
        />
      </summary>
      <div className="border-t border-hairline px-4 py-3 text-base leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
        {content}
      </div>
    </details>
  );
}
