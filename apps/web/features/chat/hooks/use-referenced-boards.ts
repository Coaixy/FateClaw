'use client';
import { useEffect, useMemo, useState } from 'react';
import type { SessionBoardSummaryDto } from '@fateclaw/contracts/chat';
import { chatSessionsApi, type Message } from '../api';

// References can point outside the current message window, including a chart
// saved without a conversation. Fetch summaries only, never another thread.
export function useReferencedBoards(
  owner: string | undefined,
  session: string,
  messages: Message[],
) {
  const ids = useMemo(() => {
    const local = new Set(
      messages.flatMap((m) =>
        m.chart_version_id && m.metadata?.kind === 'board_result'
          ? [m.chart_version_id]
          : [],
      ),
    );
    const missing = new Set(
      messages
        .flatMap((m) => m.metadata?.reading?.chartVersionIds ?? [])
        .filter((id) => !local.has(id)),
    );
    return missing.size ? JSON.stringify([...missing].sort()) : '';
  }, [messages]);
  const key =
    owner && session && ids ? JSON.stringify([owner, session, ids]) : '';
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{
    key: string;
    boards?: SessionBoardSummaryDto[];
    failed?: boolean;
  }>();
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const signal = controller.signal;
    const read = async () => {
      const versions: string[] = JSON.parse(ids);
      const boards: SessionBoardSummaryDto[] = [];
      for (let i = 0; i < versions.length; i += 50) {
        const page = await chatSessionsApi.boards(
          session,
          signal,
          versions.slice(i, i + 50),
        );
        if (signal.aborted) return;
        boards.push(...page.boards);
      }
      setState({ key, boards });
    };
    void read().catch(() => {
      if (!signal.aborted) setState({ key, failed: true });
    });
    return () => controller.abort();
  }, [key, ids, session, attempt]);
  return {
    referenceBoards: state?.key === key ? state.boards : undefined,
    failed: state?.key === key && state.failed,
    retry: () => {
      setState(undefined);
      setAttempt((v) => v + 1);
    },
  };
}
