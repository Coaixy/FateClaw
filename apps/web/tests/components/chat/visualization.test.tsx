import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { MarkdownContent } from '@fateclaw/chat-ui/components/chat/markdown-content';
import { VisualizationContext } from '@fateclaw/chat-ui/components/chat/visualization-context';
import { I18nProvider } from '@fateclaw/chat-ui/lib/i18n';
import { visualizationReference } from '@fateclaw/contracts/visualization';

vi.mock('@fateclaw/chat-ui/components/chat/artifact-renderer', () => ({
  ArtifactRenderer: ({
    entries,
  }: {
    entries: Array<{ artifactTitle: string }>;
  }) => <figure>{entries[0].artifactTitle}</figure>,
}));
const id = `visualization-${'a'.repeat(64)}`;
const reference = visualizationReference(id);

function render(
  content: string,
  pending = false,
  available = true,
  streaming = false,
  isBot = true,
) {
  const entry = {
    skill: 'visualization',
    output: '测试数据的分布。',
    artifactType: 'visualization',
    artifactTitle: '分布图',
  };
  return renderToStaticMarkup(
    <I18nProvider>
      <VisualizationContext
        value={{ entries: new Map(available ? [[id, entry]] : []), pending }}
      >
        <MarkdownContent
          content={content}
          isBot={isBot}
          isStreaming={streaming}
        />
      </VisualizationContext>
    </I18nProvider>,
  );
}

describe('inline visualizations', () => {
  it('renders a figure between its surrounding paragraphs and preserves ordinary code examples', () => {
    const html = render(`图前说明\n\n${reference}\n\n图后说明`);
    expect(html.indexOf('图前说明')).toBeLessThan(
      html.indexOf('<figure>分布图</figure>'),
    );
    expect(html.indexOf('<figure>分布图</figure>')).toBeLessThan(
      html.indexOf('图后说明'),
    );
    expect(html).not.toContain(id);
    const example = render(`\`\`\`\`markdown\n${reference}\n\`\`\`\``);
    expect(example).toContain('<pre');
    expect(example).not.toContain('<figure>');
  });

  it('keeps the explanation when a reference is pending or unavailable', () => {
    const loading = render(`文字说明\n\n${reference}`, true, false);
    expect(loading).toContain('正在生成图形');
    const missing = render(`文字说明\n\n${reference}`, false, false);
    expect(missing).toContain('暂时无法加载这张图形');
    expect(missing).toContain('文字说明');
    expect(missing).not.toContain(id);
  });
});

describe('assistant Mermaid blocks', () => {
  const diagram = '```mermaid\ngraph TD\n A["世<br/>三爻"] --> B["应爻"]\n```';

  it('previews the historic diagram in place with the original source collapsed', () => {
    const html = render(`说明\n\n${diagram}\n\n结论`);
    expect(html.indexOf('说明')).toBeLessThan(html.indexOf('<figure'));
    expect(html.indexOf('</figure>')).toBeLessThan(html.indexOf('结论'));
    expect(html).not.toContain('暂时无法加载');
    expect(html).toContain('查看图形源码');
    expect(html).not.toContain('<details open');
    expect(html.indexOf('graph TD')).toBeGreaterThan(html.indexOf('<details'));
    expect(html).toContain('&lt;br/&gt;');
    expect(html).not.toContain('visualization-');
  });

  it('does not mount a growing diagram or print intermediate source in the chat', () => {
    const partial = render(diagram.slice(0, -12), true, false, true);
    expect(partial).toContain('正在生成图形');
    expect(partial).not.toContain('graph TD');
    expect(partial).not.toContain('<figure');
    const done = render(diagram + '\n\n下一段', true, false, true);
    expect(done).toContain('下一段');
    const complete = render(
      '```mermaid\ngraph TD\n A-->B\n```\n\n下一段',
      true,
      false,
      true,
    );
    expect(complete).toContain('<figure');
  });

  it('keeps ordinary code and user examples as code', () => {
    for (const html of [
      render(diagram, false, false, false, false),
      render('````markdown\n' + diagram + '\n````'),
      render(diagram.replace('mermaid', 'text')),
    ]) {
      expect(html).toContain('<pre');
      expect(html).not.toContain('<figure');
    }
  });

  it.each(['<p>标签</p>', 'https://example.test', '%%{init: {}}%%'])(
    'keeps unsupported input out of the renderer (%s)',
    (value) => {
      const html = render(diagram.replace('应爻', value));
      expect(html).toContain('暂时无法加载这张图形');
      expect(html).not.toContain('<svg');
      expect(html).not.toContain('全屏查看');
    },
  );
});
