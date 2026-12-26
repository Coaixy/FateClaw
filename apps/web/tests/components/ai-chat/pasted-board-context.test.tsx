import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { AiChatMessageList } from '@/components/ai-chat/ai-chat-message-list';
import { renderPastedBoardContext } from '@/components/ai-chat/pasted-board-context';
import type { Message } from '@/features/chat/api';
import { I18nProvider } from '@/lib/i18n';

const entry = {
  skill: 'user-pasted-board::八字',
  output: '旧版原文',
  artifactData: {
    source: 'user_pasted_board',
    category: '八字',
    content: '年柱 甲子\n月柱 <乙丑>',
  },
};
const reply: Message = {
  id: 'reply',
  account_id: 'account',
  sender: 'assistant',
  sender_name: 'AI',
  content: '解读结果',
  timestamp: '2026-12-26T01:00:00.000Z',
  is_from_me: true,
  is_bot_message: true,
  metadata: { kind: 'final' },
  tool_context: JSON.stringify([entry]),
};

function render(readOnly: boolean) {
  return renderToStaticMarkup(
    <I18nProvider locale="zh-CN">
      <AiChatMessageList
        modern
        messages={[reply]}
        readOnly={readOnly}
        renderMessageContext={readOnly ? undefined : renderPastedBoardContext}
        loading={false}
        sending={false}
        progressLabel={null}
        selectedSession="test"
        switchingSession={false}
        showCenteredComposer={false}
        composer={null}
      />
    </I18nProvider>,
  );
}

it('offers the original multiline text as an escaped disclosure on a saved owner turn', () => {
  const html = render(false);
  expect(html).toContain('盘面原文 · 八字');
  expect(html).toContain('年柱 甲子\n月柱 &lt;乙丑&gt;');
  expect(html).not.toContain('旧版原文');
  expect(html).toContain('解读结果');
  expect(html).not.toMatch(/<details[^>]* open/);
});

it('leaves the shared conversation unchanged', () => {
  const html = render(true);
  expect(html).toContain('解读结果');
  expect(html).not.toMatch(/盘面原文|甲子|旧版原文/);
});

it('skips unrelated and invalid entries and supports older pasted output', () => {
  const context = (tool_context: string) =>
    renderPastedBoardContext({ ...reply, tool_context });
  expect(context('[{"skill":"user-pasted-board::未完成"}')).toBeNull();
  expect(context('[{"skill":"bazi-paipan","output":"排盘结果"}]')).toBeNull();
  const node = context(
    JSON.stringify([{ skill: entry.skill, output: entry.output }]),
  );
  expect(renderToStaticMarkup(<I18nProvider>{node}</I18nProvider>)).toContain(
    entry.output,
  );
});
