import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { AdminSidebar } from '../components/admin-sidebar';

vi.mock('next/navigation', () => ({ usePathname: () => '/system/models/' }));

it('shows only everyday AI settings in the owner menu', () => {
  const html = renderToStaticMarkup(
    <AdminSidebar
      session={{
        role: 'owner',
        scopes: ['admin:*'],
        home_path: '/overview',
        success: true,
      }}
    />,
  );
  expect(html).toContain('对话模型');
  expect(html).toContain('技能');
  expect(html).toContain('长期记忆');
  expect(html).not.toMatch(
    /质量评测|\/operations\/quality|Agent 设置|联合发布|配置发布|\/system\/(agent|releases)/,
  );
});
