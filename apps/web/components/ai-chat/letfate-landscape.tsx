'use client';

import { useEffect, useMemo, useState } from 'react';
import { useI18n } from '@fateclaw/chat-ui/lib/i18n';

function dayInscription(date: Date, locale: string) {
  const civil = () =>
    date.toLocaleDateString(locale, {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
    });
  if (locale === 'en') return civil();
  const calendar = new Intl.DateTimeFormat(locale, {
    calendar: 'chinese',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
  if (calendar.resolvedOptions().calendar !== 'chinese') return civil();
  const parts = calendar.formatToParts(date);
  const part = (key: string) => parts.find(({ type }) => type === key)?.value;
  const year = part('yearName');
  const month = part('month');
  const rawDay = part('day');
  if (!year || !month || !rawDay) return civil();
  const prefix = year + '年　' + month.replace('十一月', '冬月');
  // The calendar can already supply a localized day such as 初六 or 廿一.
  if (/^\p{Script=Han}+$/u.test(rawDay)) return prefix + rawDay;
  const day = Number(rawDay);
  if (!Number.isInteger(day) || day < 1 || day > 30) return civil();
  const digits = '十一二三四五六七八九';
  const dayName =
    day === 20
      ? '二十'
      : day === 30
        ? '三十'
        : (day <= 10 ? '初' : day < 20 ? '十' : '廿') + digits[day % 10];
  return prefix + dayName;
}

export function Welcome({ active }: { active: boolean }) {
  const { t, locale } = useI18n();
  const [now, setNow] = useState<Date>();
  const hour = now?.getHours();
  const dateLabel = useMemo(
    () => now && dayInscription(now, locale),
    [locale, now],
  );
  const [leaving, setLeaving] = useState(active);
  useEffect(() => {
    if (!active) {
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        setLeaving(false);
        return;
      }
      const timer = window.setTimeout(() => setLeaving(false), 380);
      return () => clearTimeout(timer);
    }
    setLeaving(true);
    const update = () => setNow(new Date());
    update();
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, [active]);
  useEffect(() => {
    if (!active || !now) return;
    const nextHour = new Date(now).setMinutes(60, 0, 0);
    const timer = window.setTimeout(
      () => setNow(new Date()),
      nextHour - now.getTime(),
    );
    return () => window.clearTimeout(timer);
  }, [active, now]);
  if (!active && !leaving) return null;
  const greeting =
    hour === undefined
      ? ''
      : t(
          hour < 5 || hour >= 18
            ? 'letfate.evening'
            : hour < 12
              ? 'letfate.morning'
              : 'letfate.afternoon',
        );
  return (
    <div className="lf-intro" aria-hidden={!active}>
      <div className="lf-welcome">
        <div className="lf-salutation">
          {dateLabel && (
            <time className="lf-inscription" dateTime={now?.toISOString()}>
              {dateLabel}
            </time>
          )}
          <h1 className="lf-greeting" aria-label={greeting}>
            {locale === 'en'
              ? greeting
              : Array.from(greeting).map((char, i) => (
                  <span key={i} style={{ animationDelay: i * 35 + 'ms' }}>
                    {char}
                  </span>
                ))}
            {greeting && locale !== 'en' && (
              <span className="lf-signature" aria-hidden="true" />
            )}
          </h1>
        </div>
      </div>
    </div>
  );
}
