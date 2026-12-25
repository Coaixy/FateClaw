import { ClipboardPaste, Compass } from 'lucide-react';

// 32-unit drawings share the same stroke weight in the picker and the
// conversation. Live six-line results replace the generic mark there.
export function ChartGlyph({ skill }: { skill: string }) {
  const name = skill.replace(/-paipan$/, '');
  const drawings = {
    iching: (
      <path d="M5 6h22M5 10h8m6 0h8M5 14h22M5 18h22M5 22h8m6 0h8M5 26h22" />
    ),
    qimen: (
      <>
        <circle cx="16" cy="16" r="11.5" />
        <path d="M16 2v5m0 18v5M2 16h5m18 0h5M22 10l-4 8-8 4 4-8zM14 14l4 4" />
      </>
    ),
    ziwei: (
      <>
        <path d="M6 9l6 7 6-2 7 5-4 6-6-3 3-8M12 16l-4 6" strokeWidth="1.25" />
        {[
          [6, 9],
          [12, 16],
          [8, 22],
          [18, 14],
          [25, 19],
          [21, 25],
          [15, 22],
        ].map(([x, y]) => (
          <circle key={x} cx={x} cy={y} r="1.65" fill="var(--lf-wash)" />
        ))}
        <path d="M23 3v7m-3.5-3.5h7" />
      </>
    ),
    bazi: (
      <>
        <path
          d="M5 6v8m7-10v10m8-7v7m7-9v9M5 18v8m7-8v10m8-10v7m7-7v9"
          strokeWidth="2.5"
        />
        <path d="M3 10h4m3 13h4m4-12h4m3 11h4" />
      </>
    ),
    meihua: (
      <>
        {[0, 72, 144, 216, 288].map((angle) => (
          <path
            key={angle}
            transform={'rotate(' + angle + ' 16 16)'}
            d="M12 10C10 1 22 1 20 10Q19.6 12 17 13.3M12 10q.4 2 3 3.3"
          />
        ))}
        <circle cx="16" cy="16" r="1.8" fill="currentColor" />
      </>
    ),
    liuren: (
      <>
        <rect x="5" y="5" width="22" height="22" rx="3" />
        <path d="M12 5v22M20 5v22M5 12h22M5 20h22" />
        <circle cx="16" cy="16" r="1.2" fill="currentColor" />
      </>
    ),
    jingzhan: (
      <>
        <path d="M4 6Q10 4 16 8Q22 4 28 6V25Q22 23 16 27Q10 23 4 25ZM16 8v19M8 10v10m4-9v10m8-10v10m4-11v10" />
      </>
    ),
  };
  if (name === 'paste') return <ClipboardPaste size={26} strokeWidth={1.45} />;
  if (!Object.hasOwn(drawings, name))
    return <Compass size={26} strokeWidth={1.45} />;
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 32 32"
      fill="none"
      width={30}
      height={30}
      strokeWidth={1.65}
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {drawings[name as keyof typeof drawings]}
    </svg>
  );
}
