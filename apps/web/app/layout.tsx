import type { Metadata, Viewport } from 'next';
import { MobileLayout } from '@/components/ui/mobile-layout';
import { AuthProvider } from '@/features/auth/providers/auth-provider';
import { ToastProvider } from '@/components/ui/toast';
import { ConfirmProvider } from '@/components/ui/confirm-dialog';
import { SiteNotices } from '@/components/site-notices';
import { I18nProvider } from '@/lib/i18n';
import './globals.css';

export const metadata: Metadata = {
  title: 'LetFate',
  icons: { icon: '/art/mark.webp' },
  description: '写下你的问题，和守义一起看盘、梳理思路。',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  interactiveWidget: 'resizes-content',
};

// 阻塞脚本在 React hydration 前同步主题和语言，避免首屏闪烁。
const themeScript = `(function(){try{var t=localStorage.getItem('theme');if(t==='light')document.documentElement.classList.add('light');else if(t==='dark')document.documentElement.classList.add('dark')}catch(e){}})()`;
const localeScript = `(function(){try{var l=localStorage.getItem('fateclaw:locale');if(l==='zh-CN'||l==='zh-TW'||l==='en'){document.documentElement.lang=l==='en'?'en':l;document.documentElement.dataset.locale=l}}catch(e){}})()`;

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        <script dangerouslySetInnerHTML={{ __html: localeScript }} />
      </head>
      <body>
        <I18nProvider>
          <AuthProvider>
            <ToastProvider>
              <ConfirmProvider>
                <MobileLayout>{children}</MobileLayout>
                <SiteNotices />
              </ConfirmProvider>
            </ToastProvider>
          </AuthProvider>
        </I18nProvider>
      </body>
    </html>
  );
}
