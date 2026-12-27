import type { SessionBoardContext } from '@fateclaw/contracts/agent';

// Never cache text or grants across calls. Only note that a particular result
// is already in this model's current transcript. Admission still rechecks the
// opened generations immediately before every subsequent provider call.
export function turnReads() {
  const done = new Set<string>();
  let repeated = 0,
    streak = 0;
  function key(
    name: string,
    raw: unknown,
    drawn: readonly SessionBoardContext[],
  ) {
    if (!raw || typeof raw !== 'object') return;
    const args = raw as Record<string, unknown>;
    if (name === 'read')
      return JSON.stringify([name, String(args.path).trim(), args.offset ?? 1]);
    if (name === 'grep')
      return JSON.stringify([
        name,
        String(args.path).trim(),
        String(args.query).trim(),
      ]);
    if (name === 'create_paipan' && args.mode === 'catalog')
      return JSON.stringify(['catalog', args.skill ?? '']);
    if (name === 'get_session_board')
      return JSON.stringify([
        'board',
        drawn.map((b) => b.sourceMessageId),
        args.mode ?? '',
        args.page ?? 1,
        args.index,
        args.sourceMessageId,
        args.skill,
      ]);
  }
  return {
    get duplicates() {
      return repeated;
    },
    get endTools() {
      return streak >= 2;
    },
    async run<T>(
      name: string,
      args: unknown,
      drawn: readonly SessionBoardContext[],
      execute: () => Promise<T>,
    ) {
      const id = key(name, args, drawn);
      if (id && done.has(id)) {
        repeated++;
        streak++;
        return {
          content: [
            {
              type: 'text' as const,
              text: '本轮已有该项结果，请直接使用前面的内容。若需后续章节，请指定新的路径或页码。',
            },
          ],
          details: { reused: true },
        };
      }
      const result = await execute();
      const details = (result as { details?: { isError?: boolean } })?.details;
      if (!details?.isError) {
        if (id) done.add(id);
        streak = 0;
      }
      return result;
    },
  };
}
