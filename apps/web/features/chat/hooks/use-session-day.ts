import { useEffect, useState } from 'react';
import type { useI18n } from '@/lib/i18n';

export const SESSION_DATE_FILTERS = [
  { value: 'all', labelKey: 'sidebar.filters.all' },
  { value: 'today', labelKey: 'sidebar.filters.today' },
  { value: '7d', labelKey: 'sidebar.filters.sevenDays' },
  { value: '30d', labelKey: 'sidebar.filters.thirtyDays' },
  { value: 'older', labelKey: 'sidebar.filters.older' },
] as const;
export type SessionDateFilter = (typeof SESSION_DATE_FILTERS)[number]['value'];

// Compare local calendar dates. Counting elapsed hours mislabels late-night
// conversations and fails on 23- and 25-hour days.
export function calendarDay(date: Date) {
  return (
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000
  );
}

export function useSessionDay() {
  const [today, setToday] = useState(() => calendarDay(new Date()));
  useEffect(() => {
    let timer: number;
    function refresh() {
      window.clearTimeout(timer);
      const now = new Date();
      setToday(calendarDay(now));
      const midnight = new Date(now).setHours(24, 0, 0, 0);
      timer = window.setTimeout(refresh, midnight - now.getTime());
    }
    refresh();
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  return today;
}

export function matchSessionDateFilter(
  ts: string,
  filter: SessionDateFilter,
  today: number,
) {
  if (filter === 'all') return true;
  const age = today - calendarDay(new Date(ts));
  if (filter === 'today') return age === 0;
  if (filter === 'older') return age >= 30;
  return age >= 0 && age < (filter === '7d' ? 7 : 30);
}

type I18n = ReturnType<typeof useI18n>;
export function formatSessionTime(
  ts: string,
  today: number,
  t: I18n['t'],
  formatDate: I18n['formatDate'],
) {
  const date = new Date(ts);
  const days = today - calendarDay(date);
  if (days === 0) return t('sidebar.today');
  if (days === 1) return t('sidebar.yesterday');
  if (days > 1 && days < 7) return t('sidebar.daysAgo', { days });
  return formatDate(date, { month: 'short', day: 'numeric' });
}
