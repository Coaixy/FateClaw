import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { AiChatMessageList } from '@fateclaw/chat-ui/components/ai-chat/ai-chat-message-list';
import { renderPastedBoardContext } from '@/components/ai-chat/pasted-board-context';
import type { Message } from '@/features/chat/api';
import { I18nProvider } from '@fateclaw/chat-ui/lib/i18n';

const entry = {
  skill: 'user-pasted-board::八字',
  output: '年柱 甲子\n月柱 <乙丑>',
  artifactData: {
    source: 'user_pasted_board',
    category: '八字',
    content: '年柱 甲子\n月柱 <乙丑>',
  },
};
const reply: Message = {
  id: 'reply',
  content: '解读结果',
  timestamp: '2026-12-26T01:00:00.000Z',
  role: 'assistant' as const,
  metadata: { kind: 'final' },
  artifacts: [entry],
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
