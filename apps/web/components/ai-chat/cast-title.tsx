import { readHexagram } from '@fateclaw/contracts/chat';
import { ArrowDown } from 'lucide-react';
import type { PaipanPreviewResponse } from '@/features/paipan/api';
import { useI18n } from '@fateclaw/chat-ui/lib/i18n';

function Gua({
  code,
  name,
  label,
  changed = false,
}: {
  code: string;
  name: string;
  label: string;
  changed?: boolean;
}) {
  return (
    <span className="lf-gua">
      <span className="lf-gua-lines" aria-hidden="true">
        {Array.from(code)
          .reverse()
          .map((value, i) => {
            const moving = value === '6' || value === '9';
            const yang = value === '7' || value === (changed ? '6' : '9');
            return (
              <i
                key={i}
                data-yang={yang}
                data-moving={moving}
                style={{ animationDelay: (5 - i) * 35 + 'ms' }}
              />
            );
          })}
      </span>
      <small>{label}</small>
      <span>{name}</span>
    </span>
  );
}

export function CastTitle({
  preview,
  onLocate,
}: {
  preview: PaipanPreviewResponse;
  onLocate: (position: number) => void;
}) {
  const { t } = useI18n();
  const { skill, output, artifactData } = preview.skillContextEntry;
  const cast = readHexagram({
    source: 'official_paipan',
    versionId: preview.previewId,
    promptText: output,
    skill,
    artifactData,
  });
  if (!cast) return t('letfate.iching');

  const single = cast.moving.length === 1;
  const index = cast.code.search(/[69]/);
  const movement = single
    ? t('letfate.movingLine', {
        line: t('aiChat.paipanFlows.iching.yaoPositions.' + index),
        position: index + 1,
      })
    : cast.moving.length
      ? t('letfate.movingCount', { count: cast.moving.length })
      : t('letfate.staticCast');
  return (
    <span className="lf-cast-title" data-static={!cast.changed}>
      <span className="lf-cast-kind">{t('letfate.iching')}</span>
      <Gua
        code={cast.code}
        label={t('reading.originalCast')}
        name={cast.name}
      />
      {cast.changed && (
        <Gua
          code={cast.code}
          label={t('reading.changedCast')}
          name={cast.changed}
          changed
        />
      )}
      <span className="lf-cast-shift">
        {cast.changed && (
          <svg
            aria-hidden="true"
            viewBox="0 0 56 10"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.25"
          >
            <path d="M1 5h53l-7-4m7 4-7 4" />
          </svg>
        )}
        {single ? (
          <button
            type="button"
            className="lf-cast-change"
            aria-label={t('letfate.locateMovingLine', { movement })}
            onClick={() => onLocate(index + 1)}
          >
            {movement}
            <ArrowDown size={14} aria-hidden="true" />
          </button>
        ) : (
          <span className="lf-cast-change">{movement}</span>
        )}
      </span>
    </span>
  );
}
