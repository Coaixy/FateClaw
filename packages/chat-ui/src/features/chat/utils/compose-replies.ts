import type { MessageDto as Message } from '@fateclaw/contracts/chat';
import {
  VISUALIZATION_ID,
  visualizationReference,
  visualizationReferences,
} from '@fateclaw/contracts/visualization';
import { splitFinalTurnMarker } from './markers';

// Tool results are committed before answer fragments. The final record owns
// the controls and settlement. Preserve the actual records for history/sync.
export type ComposedReply = Message & { beforeCard?: string };

// During streaming the board is committed between two actions. In history
// the action receipts arrive with the final reply. Keep one disclosure in
// the same place in both cases. Never move a board across text or a user.
export function placeBoardSteps(messages: Message[]): Message[] {
  const ordered: Message[] = [];
  let chart: Message | undefined;
  for (const message of messages) {
    const meta = message.metadata;
    if (
      chart &&
      (!message.is_bot_message ||
        meta?.kind !== 'tool_trace' ||
        meta.request_id !== chart.metadata?.request_id)
    ) {
      ordered.push(chart);
      chart = undefined;
    }
    if (
      message.is_bot_message &&
      meta?.kind === 'board_result' &&
      meta.request_id
    )
      chart = message;
    else ordered.push(message);
  }
  if (chart) ordered.push(chart);
  return ordered;
}
export function composeReplies(
  messages: Message[],
  sending: boolean,
): ComposedReply[] {
  const groups = new Map<
    string,
    { parts: Message[]; figures: Message[]; final?: Message }
  >();
  const omit = new Set<Message>();
  const replace = new Map<Message, ComposedReply>();
  function flush(active: boolean) {
    for (const { parts, figures, final } of groups.values()) {
      if (!final) {
        if (active) for (const figure of figures) omit.add(figure);
        continue;
      }
      if (!parts.length && !figures.length) continue;
      const intro = parts.map((m) => splitFinalTurnMarker(m.content).body);
      const body = final.content;
      const referenced = new Set(
        [...intro, body].flatMap(visualizationReferences),
      );
      const missing = figures
        .filter((m) => !referenced.has(m.id))
        .map((m) => visualizationReference(m.id));
      for (const m of [...parts, ...figures]) omit.add(m);
      const sections = [...intro];
      if (intro.length) sections.push(...missing, body);
      else {
        // With no explicit placement, use the first paragraph break. Do not
        // cut a fenced example, list or table to force a chart into the middle.
        const first = body.match(/^([^\n]+)\n\s*\n/);
        if (
          missing.length &&
          first &&
          !/^\s*(?:```|~~~|\||[-*>]|\d+\.)/.test(first[1])
        )
          sections.push(first[1], ...missing, body.slice(first[0].length));
        else sections.push(body, ...missing);
      }
      replace.set(final, {
        ...final,
        beforeCard: [...intro, ...missing].filter(Boolean).join('\n\n'),
        content: sections.filter(Boolean).join('\n\n'),
      });
    }
    groups.clear();
  }
  for (const message of messages) {
    if (!message.is_bot_message) {
      flush(false);
      continue;
    }
    const id = message.metadata?.request_id;
    if (!id) continue;
    const kind = message.metadata?.kind;
    const group = groups.get(id) ?? {
      parts: [],
      figures: [],
      final: undefined,
    };
    if (kind === 'assistant' && !message.tool_context)
      group.parts.push(message);
    if (kind === 'visualization_result' && VISUALIZATION_ID.test(message.id))
      group.figures.push(message);
    if (kind === 'final') group.final = message;
    groups.set(id, group);
  }
  flush(sending);
  return messages.filter((m) => !omit.has(m)).map((m) => replace.get(m) ?? m);
}

/** Compact action receipts stay on the final message, never in the paging cursor. */
export function expandTurnSteps(messages: Message[]): Message[] {
  const visible = new Set<string>();
  return messages.flatMap((m) => {
    if (!m.is_bot_message) visible.clear();
    if (m.metadata?.kind === 'tool_trace' && m.metadata.tool_call_id)
      visible.add(m.metadata.tool_call_id);
    const steps = m.metadata?.steps;
    if (!Array.isArray(steps) || !m.is_bot_message) return [m];
    const rows: Message[] = [];
    for (const step of steps) {
      if (
        !step?.tool_name ||
        !step.tool_call_id ||
        visible.has(step.tool_call_id)
      )
        continue;
      visible.add(step.tool_call_id);
      rows.push({
        id: 'receipt-' + m.id + '-' + step.tool_call_id,
        account_id: m.account_id,
        sender: m.sender,
        sender_name: m.sender_name,
        timestamp: step.at || m.timestamp,
        is_from_me: true,
        is_bot_message: true,
        content: step.tool_name,
        metadata: {
          kind: 'tool_trace',
          request_id: m.metadata?.request_id,
          tool_name: step.tool_name,
          tool_call_id: step.tool_call_id,
          tool_status:
            step.tool_status === 'running' ? 'failed' : step.tool_status,
        },
      });
    }
    return [...rows, m];
  });
}
