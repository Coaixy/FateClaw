import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { AiChatMessageList, ToolResultSources } from '@/components/ai-chat/ai-chat-message-list';
import type { Message } from '@/features/chat/api';
import { I18nProvider } from '@/lib/i18n';

describe('AiChatMessageList trajectory collapse', () => {
  it('offers an accessible copy action only after the answer settles', () => {
    const finalHtml = renderMessages([
      createMessage({ id: 'final', content: '可复用的回答', metadata: { kind: 'final' } }),
    ]);
    const streamingHtml = renderMessages([
      createMessage({ id: 'streaming', content: '尚未完成的回答', metadata: { kind: 'streaming' } }),
    ], true);

    expect(finalHtml).toContain('aria-label="复制回答"');
    expect(streamingHtml).not.toContain('aria-label="复制回答"');
  });

  it('links only absolute web sources and shows the actual destination domain', () => {
    const html = renderToStaticMarkup(
      <ToolResultSources items={[
        { title: 'Article', url: 'https://example.test/article', domain: 'unrelated.test' },
        { title: 'Local document', url: 'file:///private/document' },
        { title: 'Script', url: 'javascript:alert(1)' },
        { title: 'Relative', url: '/internal/document' },
      ]} />,
    );

    expect(html).toContain('href="https://example.test/article"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('example.test');
    expect(html).not.toContain('unrelated.test');
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(html).toContain('Local document');
    expect(html).toContain('Script');
    expect(html).toContain('Relative');
  });

  it('renders final replies with multiple headings without delivery cards', () => {
    const html = renderMessages([
      createMessage({
        id: 'final',
        content: '## Analysis\nReading details\n\n## ⚠ Notes\nAdditional context',
        metadata: { kind: 'final' },
      }),
    ]);

    expect(html).toContain('Reading details');
    expect(html).toContain('Additional context');
    expect(html).not.toContain('复制给客户');
    expect(html).not.toContain('仅卦师可见');
    expect(html).not.toContain('aria-expanded=');
  });

  it('keeps a streaming thinking block collapsed initially', () => {
    const html = renderMessages(
      [
        createMessage({
          id: 'thinking',
          content: '这里是默认不应显示的思考详情',
          metadata: { kind: 'thinking' },
        }),
      ],
      true,
    );

    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('思考与执行过程');
    expect(html).not.toContain('这里是默认不应显示的思考详情');
  });

  it('keeps standalone tool traces inside one collapsed frame', () => {
    const html = renderMessages([
      createMessage({
        id: 'board-tool',
        content: '盘面',
        metadata: {
          kind: 'tool_trace',
          tool_name: 'get_session_board',
          tool_status: 'completed',
          tool_path: 'private/board.txt',
        },
      }),
      createMessage({
        id: 'read-tool',
        content: '查阅',
        metadata: {
          kind: 'tool_trace',
          tool_name: 'read',
          tool_status: 'completed',
          tool_path: 'lichunwen-liuyao/SKILL.md',
        },
      }),
      createMessage({
        id: 'final',
        content: '最终回复',
        metadata: { kind: 'final' },
      }),
    ]);

    expect(html.match(/aria-expanded="false"/g)).toHaveLength(1);
    expect(html).toContain('思考与执行过程');
    expect(html).toContain('2 项');
    expect(html).not.toContain('lichunwen-liuyao/SKILL.md');
  });

  it('merges thinking and tool traces into one collapsed frame', () => {
    const html = renderMessages([
      createMessage({
        id: 'thinking',
        content: '合并框内的思考详情',
        metadata: { kind: 'thinking' },
      }),
      createMessage({
        id: 'read-tool',
        content: '查阅',
        metadata: {
          kind: 'tool_trace',
          tool_name: 'read',
          tool_status: 'completed',
          tool_path: 'merged/SKILL.md',
        },
      }),
      createMessage({
        id: 'final',
        content: '最终回复',
        metadata: { kind: 'final' },
      }),
    ]);

    expect(html.match(/aria-expanded="false"/g)).toHaveLength(1);
    expect(html).toContain('思考与执行过程');
    expect(html).toContain('2 项');
    expect(html).not.toContain('合并框内的思考详情');
    expect(html).not.toContain('merged/SKILL.md');
  });
});

describe('LetFate failed replies', () => {
  const question = {
    ...createMessage({ id: 'q', content: '上次的盘怎么看？', metadata: null }),
    is_bot_message: false,
  };
  const error = createMessage({
    id: 'error',
    content: '抱歉，AI 服务暂时不可用',
    metadata: { kind: 'error', duration_ms: 20497, actual_charge_coins: 0 },
  });
  const modern = { modern: true, onRestoreQuestion: () => {} };

  it('presents a saved error once with the confirmed charge and draft recovery', () => {
    const html = renderMessages([question, error], false, modern);
    expect(html).toContain('这次没能回复，请稍后再试。');
    expect(html).toContain('本次未扣积分');
    expect(html).toContain('取回问题');
    expect(html.match(/role="alert"/g)).toHaveLength(1);
    expect(html).not.toMatch(/抱歉|text-error|耗时|复制回答/);
  });

  it('keeps specific guidance and does not guess the cost of an unsettled turn', () => {
    const wallet = { ...error, content: '积分不足', metadata: { kind: 'error' } };
    const html = renderMessages([question, wallet], false, modern);
    expect(html).toContain('积分不足');
    expect(html).toContain('href="/wallet"');
    expect(html).not.toMatch(/取回问题|本次未扣积分/);
  });

  it('never restores from shared, pending, historical or pasted-board turns', () => {
    const pasted = { ...question, metadata: { kind: 'user_pasted_board' } };
    expect(renderMessages([question, error], false, { ...modern, readOnly: true })).not.toContain('取回问题');
    expect(renderMessages([question, error], true, modern)).not.toContain('取回问题');
    expect(renderMessages([question, error, pasted], false, modern)).not.toContain('取回问题');
    expect(renderMessages([pasted, error], false, modern)).not.toContain('取回问题');
  });
});

it('collapses only forced fields from a linked legacy form and keeps the original answer readable', () => {
  const choice = '不用生辰，改起一卦问财';
  const title = '按生辰起盘吗？';
  const questions = [
    { title, options: [{ label: '按生辰起盘' }, { label: choice }] },
    { title: '出生地是哪里？', options: [], when: { question: 1, options: [1] } },
  ];
  const form = createMessage({
    id: 'q', content: title + '\n出生地是哪里？',
    metadata: { kind: 'final', question_id: 'q', questions },
  });
  const answer = {
    ...form, id: 'a', is_bot_message: false, metadata: { answer_to: 'q' },
    content: title + ' ' + choice + '\n出生地是哪里？ 无',
  };
  const html = renderMessages([form, answer], false, { modern: true });
  expect(html).toContain('<p>' + choice + '</p>');
  expect(html).toContain('<details class="lf-original-answer">');
  expect(html).toContain('原始回答');
  expect(html.split('</summary>')[1]).toContain('出生地是哪里？ 无');
  expect(renderMessages([answer], false, { modern: true })).not.toContain('原始回答');
});

it('shows the casting method and exact moving position on the saved board', () => {
  const lines = (code: string) => Array.from(code, (v,i) => ({ position: i+1, yaoValue: Number(v) }));
  const raw = {
    method: 'lueshifa', yaoString: '786877', ganZhiDay: {gz:'甲戌'},
    benGua: { guaName: '益', yaoList:lines('786877') },
    zhiGua: { guaName: '家人', yaoList:lines('787877') },
  };
  const message = createMessage({id:'board', content:'已生成六爻排盘。',metadata:{kind:'board_result'}});
  message.tool_context = JSON.stringify([{skill:'iching-paipan',output:message.content,artifactType:'skill.iching-paipan',artifactTitle:'六爻排盘',artifactData:raw}]);
  const html=renderMessages([message],false,{modern:true});
  expect(html).toContain('风雷益 → 风火家人');
  expect(html).toContain('略筮法 · 三爻动 · 甲戌日');
});

it('omits zero-duration billing footers on server rules, but always shows a charge', () => {
  const meta = { kind: 'final', rule: true, duration_ms: 13, actual_charge_coins: 0 };
  const reply = createMessage({ id: 'q', content: '想怎么起卦？', metadata: meta });
  const options = { modern: true, questionCard: 'interact' };
  expect(renderMessages([reply], false, options)).not.toContain('lf-reply-meta');
  const charged = { ...reply, metadata: { ...meta, actual_charge_coins: 0.23 } };
  expect(renderMessages([charged], false, options)).toContain('lf-reply-meta');
});

it('keeps interactive questions exclusive to the latest settled reply in an editable conversation', () => {
  const reply = createMessage({ id: 'q', content: '你的出生地是哪里？', metadata: { kind: 'final' } });
  const options = { modern: true, questionCard: 'interact' };
  expect(renderMessages([reply], false, options)).toContain('interact');
  expect(renderMessages([reply], false, { ...options, readOnly: true })).toContain(reply.content);
  expect(renderMessages([reply], true, options)).not.toContain('interact');
  expect(renderMessages([reply, { ...reply, id: 'a', is_bot_message: false }], false, options)).not.toContain('interact');
});

/** 渲染带中文多语言上下文的消息列表，供折叠态断言使用。 */
function renderMessages(
  messages: Message[],
  sending = false,
  options: { modern?: boolean; readOnly?: boolean; questionCard?: string; onRestoreQuestion?: () => void } = {},
): string {
  return renderToStaticMarkup(
    <I18nProvider>
      <AiChatMessageList
        {...options}
        messages={messages}
        loading={false}
        sending={sending}
        progressLabel={null}
        selectedSession="session-1"
        switchingSession={false}
        showCenteredComposer={false}
        composer={null}
      />
    </I18nProvider>,
  );
}

/** 创建测试所需的最小机器人消息。 */
function createMessage({
  id,
  content,
  metadata,
}: {
  id: string;
  content: string;
  metadata: Message['metadata'];
}): Message {
  return {
    id,
    account_id: 'account-1',
    sender: 'assistant',
    sender_name: 'AI',
    content,
    timestamp: '2026-07-16T00:00:00.000Z',
    is_from_me: false,
    is_bot_message: true,
    metadata,
  };
}
