'use client';

import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import {
  ArrowDown,
  Compass as CompassIcon,
  Maximize2,
  RotateCcw,
  SkipForward,
  ScrollText,
} from 'lucide-react';
import { useI18n } from '../../lib/i18n';
import { lineNames, type Cast, type Compass, type Palace } from './board-data';
import { Scenery } from './scenery';
import {
  guideTo,
  reduceMotion,
  ThreadContext,
  type BoardBinding,
} from './thread';

export function InteractiveBoard({
  binding,
  live,
  onOpen,
}: {
  binding: BoardBinding;
  live: boolean;
  onOpen: () => void;
}) {
  const { t } = useI18n();
  const { id, data } = binding,
    isQi = data.kind === 'compass';
  const thread = useContext(ThreadContext);
  const root = useRef<HTMLElement>(null);
  const [playing, setPlaying] = useState(live);
  const [spot, setSpot] = useState<number>();
  const [back, setBack] = useState<HTMLElement | null>(null);
  const [pair, setPair] = useState(false);
  const title = isQi
    ? t('reading.qimen')
    : t(data.liuyao ? 'reading.six' : 'reading.classic');
  const label = isQi
    ? data.ju
    : data.name + (data.changed ? ' → ' + data.changed : '');
  useEffect(() => {
    if (!playing) return;
    const finish = () => setPlaying(false);
    const duration = reduceMotion()
      ? 0
      : isQi
        ? 2120
        : data.changed
          ? 2050
          : 1350;
    const timeout = window.setTimeout(finish, duration);
    const hide = () => {
      if (document.hidden) finish();
    };
    document.addEventListener('visibilitychange', hide);
    return () => {
      window.clearTimeout(timeout);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [playing, isQi, data]);
  useLayoutEffect(() => {
    if (!thread) return;
    let frame = 0;
    const release = thread.register(id, ({ at, from, manual, pair }) => {
      if (typeof at !== 'number' || !root.current) return;
      if (manual) {
        setPlaying(false);
        const view = root.current
          .closest('[data-artifact-viewport]')
          ?.getBoundingClientRect();
        if (view && root.current.getBoundingClientRect().top < view.top - 5)
          setBack(from);
      }
      if (!isQi && data.liuyao) setPair(!!pair);
      setSpot(at);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const cell = root.current?.querySelector<HTMLElement>(
          '[data-locus="' + at + '"]',
        );
        if (cell) guideTo(from, cell, manual, !isQi);
      });
    });
    return () => {
      release();
      cancelAnimationFrame(frame);
    };
  }, [thread, id, isQi, data]);
  function select(index: number) {
    setPlaying(false);
    setSpot(index);
  }
  function replay() {
    if (!playing) {
      setSpot(undefined);
      setPair(false);
    }
    setPlaying(!playing);
  }
  return (
    <section
      className="lf-reading-board"
      ref={root}
      aria-label={title + ' · ' + label}
      data-reveal={playing || undefined}
      data-type={data.kind}
    >
      <div className="lf-board-toolbar">
        <span>
          {isQi ? <CompassIcon size={16} /> : <ScrollText size={16} />} {title}
        </span>
        {back?.isConnected && (
          <button
            type="button"
            onClick={() => {
              back.scrollIntoView({
                block: 'center',
                behavior: 'instant',
              });
              back.focus({ preventScroll: true });
              setBack(null);
            }}
          >
            <ArrowDown size={15} />
            {t('reading.back')}
          </button>
        )}
        <button
          type="button"
          className="lf-board-play"
          onClick={replay}
          aria-label={t(
            playing
              ? 'reading.skip'
              : isQi
                ? 'reading.replayQi'
                : 'reading.replayCast',
          )}
        >
          {playing ? <SkipForward size={15} /> : <RotateCcw size={15} />}
          <span>{t(playing ? 'reading.skip' : 'reading.replay')}</span>
        </button>
        <button
          type="button"
          className="lf-board-open"
          aria-haspopup="dialog"
          onClick={onOpen}
        >
          <Maximize2 size={14} />
          {t('reading.original')}
        </button>
      </div>
      {isQi ? (
        <CompassBoard
          data={data}
          spot={spot ?? data.envoy.index}
          select={select}
          playing={playing}
        />
      ) : (
        <InkBoard
          cast={data}
          spot={spot}
          select={select}
          pair={pair}
          onPair={(p) => {
            setPlaying(false);
            setSpot(undefined);
            setPair(p);
          }}
        />
      )}
    </section>
  );
}

function palaceSummary(cell: Palace) {
  return [
    cell.label,
    cell.direction !== cell.label && cell.direction,
    cell.door,
    ...cell.stars,
    cell.spirit,
  ]
    .filter(Boolean)
    .join(' · ');
}
function CompassBoard({
  data,
  spot,
  select,
  playing,
}: {
  data: Compass;
  spot: number;
  select: (index: number) => void;
  playing: boolean;
}) {
  const { t } = useI18n();
  const { cells, chief, envoy } = data;
  const cell = cells[spot];
  return (
    <div className="lf-board-art lf-sky">
      <Scenery scene="sky" />
      <div className="lf-compass">
        <Scenery
          scene="dial"
          active={playing ? envoy.index : spot}
          animate={playing}
        />
        <div
          className="lf-palaces"
          role="group"
          aria-label={t('reading.palaces')}
        >
          {cells.map((c) => (
            <button
              type="button"
              key={c.index}
              data-locus={c.index}
              aria-pressed={spot === c.index}
              aria-label={palaceSummary(c)}
              style={
                {
                  '--order': [0, 1, 2, 7, 8, 3, 6, 5, 4][c.index],
                } as CSSProperties
              }
              onClick={() => select(c.index)}
            >
              {c.short || <i className="lf-yinyang" aria-hidden="true" />}
            </button>
          ))}
        </div>
      </div>
      <div className="lf-register">
        {data.clock && (
          <div aria-hidden="true" className="lf-chart-time">
            <strong>{data.clock.split(' ')[1]}</strong>
            <span>{data.clock.split(' ')[0]}</span>
          </div>
        )}
        <div className="lf-qi-heading">
          <span>
            {t('reading.method')} · {data.method}
          </span>
          <h3>
            {data.ju}
            {data.yuan && <small>{data.yuan}</small>}
          </h3>
          <p>{data.calendar}</p>
        </div>
        <div className="lf-offices">
          {[envoy, chief].map((m, i) => (
            <button
              type="button"
              key={i}
              aria-pressed={spot === m.index}
              onClick={() => select(m.index)}
            >
              <i aria-hidden="true" />
              <span>{t(i ? 'reading.chief' : 'reading.envoy')}</span>
              <strong>{m.name}</strong>
              <span>{cells[m.index].label}</span>
            </button>
          ))}
        </div>
        <p className="lf-position" aria-live="polite" aria-atomic="true">
          {palaceSummary(cell)}
        </p>
      </div>
      <i className="lf-spark" aria-hidden="true" />
      <i className="lf-spark" aria-hidden="true" />
    </div>
  );
}

function polarity(v: string) {
  return v === '7' || v === '9';
}
function Brush({ value }: { value: string }) {
  return (
    <span className="lf-brush" aria-hidden="true">
      <i />
      {!polarity(value) && <i />}
    </span>
  );
}

function InkBoard({
  cast,
  spot,
  select,
  pair,
  onPair,
}: {
  cast: Cast;
  spot?: number;
  select: (index: number) => void;
  pair: boolean;
  onPair: (pair: boolean) => void;
}) {
  const { t } = useI18n();
  const moved = cast.moving.length > 0;
  const links = Array.from(cast.code, (v, i) => {
    const name = lineNames[i],
      active = spot === i;
    const change = v === '6' || v === '9';
    const office = cast.liuyao
      ? cast.shi === name
        ? '世'
        : cast.ying === name
          ? '应'
          : ''
      : '';
    const line = [
      name,
      polarity(v) ? '阳' : '阴',
      office,
      change && (polarity(cast.next[i]) ? '变阳' : '变阴'),
    ]
      .filter(Boolean)
      .join('，');
    return (
      <button
        type="button"
        className="lf-cast-line"
        key={i}
        aria-label={line}
        aria-pressed={active}
        data-locus={i}
        data-mark={(pair ? !!office : change) || undefined}
        style={{ '--line': i } as CSSProperties}
        onClick={() => select(i)}
      >
        <span className="lf-ben">
          {pair && office && <b aria-hidden="true">{office}</b>}
          <Brush value={v} />
        </span>
        {moved && (
          <>
            <span className="lf-line-link">
              {change && (
                <svg
                  viewBox="0 0 70 10"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <path
                    d="M3 5Q19 3 33 5T65 5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.3"
                  />
                  <circle cx="3" cy="5" r="2.14" fill="currentColor" />
                  <path d="M60 1L69 5L60 9L62 5Z" fill="currentColor" />
                </svg>
              )}
            </span>
            <span className="lf-zhi">
              <Brush value={cast.next[i]} />
            </span>
          </>
        )}
      </button>
    );
  });
  const name = spot !== undefined ? lineNames[spot] : '';
  const result =
    spot !== undefined
      ? [
          name,
          polarity(cast.code[spot]) ? '阳爻' : '阴爻',
          cast.moving.includes(name)
            ? polarity(cast.next[spot])
              ? '变阳'
              : '变阴'
            : '静',
          cast.liuyao &&
            (name === cast.shi ? '世爻' : name === cast.ying ? '应爻' : ''),
        ]
          .filter(Boolean)
          .join(' · ')
      : pair
        ? '世在' + cast.shi + ' · 应在' + cast.ying
        : cast.moving.length === 6
          ? '六爻皆动'
          : moved
            ? cast.moving.join('、') + '动'
            : '静卦';
  return (
    <div
      className="lf-board-art lf-parchment"
      data-pair={pair || undefined}
      data-static={!moved || undefined}
    >
      <Scenery scene="paper" />
      <p className="lf-cast-method">{cast.method || t('reading.classic')}</p>
      <i className="lf-imprint" aria-hidden="true" />
      <div className="lf-cast-names">
        <h3>
          <small>{t('reading.originalCast')}</small>
          {cast.name}
        </h3>
        {moved && (
          <h3>
            <small>{t('reading.changedCast')}</small>
            {cast.changed}
          </h3>
        )}
      </div>
      <div
        className="lf-cast-rows"
        role="group"
        aria-label={t('reading.lines')}
      >
        {links.reverse()}
      </div>
      <div className="lf-cast-controls">
        <span aria-live="polite" aria-atomic="true">
          {result}
        </span>
        {cast.liuyao && (
          <div>
            <button
              type="button"
              aria-pressed={!pair}
              onClick={() => onPair(false)}
            >
              {t(moved ? 'reading.moving' : 'reading.lines')}
            </button>
            <button
              type="button"
              aria-pressed={pair}
              onClick={() => onPair(true)}
            >
              {t('reading.pair')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
