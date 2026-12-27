import type { SessionBoardContext } from '@fateclaw/contracts/agent';
import type { ToolResultMessage } from '@earendil-works/pi-ai';

type Result = Pick<ToolResultMessage, 'isError' | 'details'>;

export function toolOutcome(result: Result) {
  const details = result.details as
    { isError?: boolean; reused?: boolean } | undefined;
  if (result.isError || details?.isError) return 'failed';
  return details?.reused ? 'reused' : 'new';
}

export function turnReads() {
  const done = new Set<string>();
  let repeated = 0,
    stalledRounds = 0,
    repeatedRounds = 0;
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
        args.page ?? 1,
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
    shouldClose(results: Result[]) {
      if (!results.length) return false;
      const outcomes = results.map(toolOutcome);
      stalledRounds = outcomes.includes('new') ? 0 : stalledRounds + 1;
      repeatedRounds = outcomes.every((result) => result === 'reused')
        ? repeatedRounds + 1
        : 0;
      return repeatedRounds >= 2 || stalledRounds >= 5;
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
      if (id && !details?.isError) done.add(id);
      return result;
    },
  };
}
