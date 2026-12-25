'use client';

import { Check } from 'lucide-react';
import { useId } from 'react';
import { useI18n } from '@/lib/i18n';
import { useTheme } from '@/lib/use-theme';

function PaperPreview({ dark = false }: { dark?: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 112 92"
      data-dark={dark}
      preserveAspectRatio="xMidYMid slice"
    >
      <rect width="112" height="92" fill="var(--sample-paper)" />
      <g fill="var(--sample-ink)">
        <path
          d="M0 34L10 27L17 33L22 31 34 44 41 42 52 54 65 48 76 51 93 32 98 35 112 24V72H0Z"
          opacity=".22"
        />
        <path
          d="M0 39L10 37 23 43 31 42 45 57 55 60 66 55 76 57 89 48 101 35 112 41V67H0Z"
          opacity=".31"
        />
        <path
          d="M0 42L10 45 15 53 21 54 36 68H0ZM112 43L101 50 96 57 88 61 82 68H112Z"
          opacity=".63"
        />
        <path
          d="M13 14h11m-11 4h7"
          stroke="var(--sample-ink)"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
        <circle cx="96" cy="15" r="4.5" opacity=".75" />
      </g>
      <circle cx="74" cy="32" r="6" fill="#C56F4F" />
      <rect
        x="11"
        y="63"
        width="90"
        height="18"
        rx="8"
        fill="var(--sample-paper)"
        stroke="var(--sample-ink)"
        strokeOpacity=".18"
      />
      <rect
        x="18"
        y="71"
        width="31"
        height="2"
        rx="1"
        fill="var(--sample-ink)"
        opacity=".45"
      />
      <circle cx="92" cy="72" r="4" fill="var(--sample-ink)" />
    </svg>
  );
}

export function TabAppearance() {
  const { t } = useI18n();
  const { mode, setMode } = useTheme();
  const name = useId();
  return (
    <fieldset className="lf-themes">
      <legend>{t('letfate.theme')}</legend>
      <div>
        {(['light', 'dark', 'system'] as const).map((option) => (
          <label key={option}>
            <input
              type="radio"
              name={name}
              checked={mode === option}
              value={option}
              onChange={() => setMode(option)}
            />
            <span className="lf-sample">
              <PaperPreview dark={option === 'dark'} />
              {option === 'system' && <PaperPreview dark />}
            </span>
            <span className="lf-sample-label">
              {mode === option && (
                <Check size={15} strokeWidth={2.4} aria-hidden="true" />
              )}
              {t('sidebar.themes.' + option)}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
