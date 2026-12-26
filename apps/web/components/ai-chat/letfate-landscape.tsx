'use client';

import { useEffect, useState } from 'react';
import { useI18n } from '@/lib/i18n';

// Keep the painting mounted while it fades into the first reply.
export function Welcome({ active }: { active: boolean }) {
  const { t, locale } = useI18n();
  const [hour, setHour] = useState<number>();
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
    const update = () => setHour(new Date().getHours());
    update();
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, [active]);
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
      <div className="lf-scene" aria-hidden="true" />
    </div>
  );
}
