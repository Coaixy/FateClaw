import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { ModelPreflightResult } from '../components/models/model-preflight';

it('limits the result panel to the scenario outcomes', () => {
  const html = renderToStaticMarkup(
    <ModelPreflightResult
      report={{
        ok: false,
        profile: 1,
        checks: ['日常问候', '带盘解读', '结构化补问', '长对话'].map(
          (label, i) => ({
            label,
            ok: i !== 3,
            pairs: 24,
            retained: 0,
            nodes: [
              {
                name: 'node',
                protocol: 'openai-completions',
                estimated: 9782,
                output: 8192,
                window: 16384,
                fits: false,
              },
            ],
          }),
        ),
      }}
    />,
  );
  expect(html.replace(/<[^>]*>/g, '')).toEqual(
    '预检未通过日常问候通过带盘解读通过结构化补问通过长对话阻塞',
  );
});
