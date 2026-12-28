import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import BaziChart from '@fateclaw/chat-ui/components/charts/bazi-chart';
import JingzhanChart from '@fateclaw/chat-ui/components/charts/jingzhan-chart';
import LiuyaoChart from '@fateclaw/chat-ui/components/charts/liuyao-chart';
import MeihuaChart from '@fateclaw/chat-ui/components/charts/meihua-chart';

function render(element: React.ReactElement) {
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(element);
  return host;
}

it('shows Bazi pillars without rendering the pattern supplied by the engine', () => {
  const data = {
    bazi: { baziString: '丙午 庚子 甲戌 己巳' },
    pattern: { name: '正官格', reliability: '确定', description: '月令透正官' },
  };
  const host = render(<BaziChart data={data} />);
  expect(host.textContent).toContain(data.bazi.baziString);
  expect(host.textContent).not.toMatch(/格局|正官格|月令透正官|可信度/);
});

const hexagram = {
  fullName: '雷泽归妹',
  lines: ['yang', 'yang', 'yin', 'yang', 'yin', 'yin'] as const,
};
const plum = {
  method: 'time',
  mainHexagram: hexagram,
  mutualHexagram: hexagram,
  changedHexagram: hexagram,
  oppositeHexagram: hexagram,
  reversedHexagram: hexagram,
  movingLine: 6,
  body: { position: 'upper' },
  use: { position: 'lower' },
  elementRelation: { kind: 'same' },
};

it('places time, pillars, day void and source above the five plain diagrams', () => {
  const time = {
    solar: { text: '2026年12月26日 09:49:00' },
    lunar: { text: '农历十一月十八' },
    ganzhi: {
      year: { name: '丙午' },
      month: { name: '庚子' },
      day: { name: '甲戌' },
      hour: { name: '己巳' },
    },
    dayVoidBranches: [{ name: '申' }, { name: '酉' }],
  };
  const host = render(<MeihuaChart data={{ ...plum, time }} />);
  expect(host.textContent).toMatch(
    /时间.*09:49.*农历.*四柱丙午 庚子 甲戌 己巳.*空亡申、酉.*起卦方式时间起卦.*本卦.*互卦.*变卦.*错卦.*综卦/,
  );
  expect(host.textContent).not.toMatch(/动爻|体|用/);
  expect(host.querySelectorAll('.plum-lines i')).toHaveLength(30);
  expect(host.querySelector('.plum-lines i')?.getAttribute('data-line')).toBe(
    'yin',
  );
});

it('does not invent timestamps on older number casts', () => {
  const host = render(
    <MeihuaChart
      data={{
        ...plum,
        method: 'counts',
        source: { method: 'number', numbers: { upper: 3, lower: 4 } },
      }}
    />,
  );
  expect(host.textContent).toContain('报数 · 3、4');
  expect(host.textContent).not.toMatch(/时间|四柱|空亡/);
});

const lines = Array.from({ length: 6 }, (_, i) => ({
  position: i + 1,
  yaoValue: 7 as const,
  isMoving: false,
  liuQin: '官鬼',
  liuShou: '朱雀',
  shiYing: i === 2 ? '世' : i === 5 ? '應' : '',
  naJia: '乙卯',
  wuXing: '木',
  naYin: '大溪水',
}));

it('renders each Liuyao position once, with detail records matched to their host', () => {
  const benGua = {
    guaName: '比',
    yaoList: lines.map((line, i) =>
      i ? line : { ...line, isMoving: true, yaoValue: 6 as const },
    ),
    fuShen: [
      { hostPosition: 1, fuNaJia: '乙未', fuLiuQin: '兄弟', fuWuXing: '土' },
      { hostPosition: 6, fuNaJia: '甲寅', fuLiuQin: '官鬼', fuWuXing: '木' },
      { hostPosition: 3, fuNaJia: '戊午', fuLiuQin: '妻财', fuWuXing: '火' },
    ],
    pangFuShen: [
      { hostPosition: 1, fuNaJia: '甲子', fuLiuQin: '妻财', fuWuXing: '水' },
    ],
  };
  const host = render(
    <LiuyaoChart
      data={{
        benGua,
        zhiGua: { guaName: '屯', yaoList: lines },
        shenSha: { 驿马: ['申'] },
      }}
    />,
  );
  const rows = host.querySelectorAll('.six-row');
  expect(rows).toHaveLength(6);
  expect(rows[0].getAttribute('data-lf-line')).toBe('应');
  expect(rows[3].getAttribute('data-lf-line')).toBe('世');
  expect(rows[5].textContent).toContain('×');
  expect(host.querySelectorAll('[data-transformed=true]')).toHaveLength(1);
  expect(host.querySelectorAll('.six-symbol b')).toHaveLength(2);
  expect(host.querySelectorAll('.six-hidden > span')).toHaveLength(2);
  expect(host.querySelector('.six-head')?.textContent).toContain('六神伏神');
  expect(host.querySelectorAll('details.six-line[open]')).toHaveLength(0);
  expect(rows[5].querySelector('.six-hidden')?.textContent).toBe('兄弟乙未土');
  expect(rows[3].querySelector('.six-hidden')?.textContent).toBe('妻财戊午火');
  expect(rows[0].querySelector('.six-hidden')?.textContent).toBe('');
  for (const row of rows) {
    expect(row.tagName).toBe('SUMMARY');
    expect(row.textContent).not.toMatch(
      /初爻|二爻|三爻|四爻|五爻|上爻|纳音|旁伏/,
    );
  }
  expect(rows[5].nextElementSibling?.textContent).toMatch(
    /大溪水.*旁伏.*妻财.*甲子水/,
  );
  expect(rows[3].nextElementSibling?.textContent).not.toContain('甲子水');
  expect(host.querySelector('.six-gods')?.textContent).toContain('驿马申');
});

it('shows 神煞 with the calendar and keeps scripture inside the selected line', () => {
  const yaoCi = ['初六', '六二', '九三', '九四', '九五', '上六'];
  const benGua = {
    guaName: '咸',
    yaoList: lines,
    yaoCi,
    guaCi: '亨，利贞，取女吉。',
    tuanCi: '彖︰咸，感也。',
  };
  const host = render(
    <LiuyaoChart
      data={{
        benGua,
        zhiGua: benGua,
        ganZhiDay: { gz: '甲戌' },
        dayKong: '申酉',
        shenSha: { 驿马: ['申'], 天乙贵人: ['丑', '未'], 华盖: [] },
      }}
    />,
  );
  const gods = host.querySelector('.six-pillars + .six-void + .six-gods');
  expect(gods?.textContent).toBe('驿马申天乙贵人丑·未');
  expect(gods?.nextElementSibling?.classList.contains('six-head')).toBe(true);
  expect(host.querySelectorAll('details')).toHaveLength(6);
  expect(host.textContent).not.toContain('卦爻辞 · 彖辞');
  const details = host.querySelectorAll('.six-line > .six-line-info');
  expect(details).toHaveLength(6);
  details.forEach((info, index) => {
    expect(info.textContent).toContain(
      '爻辞' + yaoCi[5 - index] + '卦辞' + benGua.guaCi + '彖辞咸，感也。',
    );
    expect(yaoCi.filter((verse) => info.textContent?.includes(verse))).toEqual([
      yaoCi[5 - index],
    ]);
  });
});

it('keeps one set of lines for a static cast', () => {
  const gua = {
    guaName: '乾',
    yaoList: lines,
    fuShen: [
      { hostPosition: 3, fuLiuQin: '官鬼', fuNaJia: '乙卯', fuWuXing: '木' },
    ],
  };
  const host = render(<LiuyaoChart data={{ benGua: gua, zhiGua: gua }} />);
  expect(host.textContent).toContain('静卦');
  expect(host.querySelector('.six-hidden')).toBeNull();
  expect(host.querySelector('[data-transformed=true]')).toBeNull();
  expect(host.querySelectorAll('.six-cell')).toHaveLength(6);
  expect(host.querySelector('.six-gods')).toBeNull();
  expect(host.textContent).not.toMatch(/爻辞|卦辞|彖辞/);
});

it('shows the missing relative and only the two corresponding changes in 既济之随', () => {
  const code = '789678';
  const names = ['子孙', '官鬼', '兄弟', '父母', '官鬼', '兄弟'];
  const labels = ['己卯木', '己丑土', '己亥水', '戊申金', '戊戌土', '戊子水'];
  const base = lines.map((item, i) => ({
    ...item,
    liuQin: names[i],
    naJia: labels[i].slice(0, 2),
    wuXing: labels[i][2],
    yaoValue: Number(code[i]) as 6 | 7 | 8 | 9,
    isMoving: i === 2 || i === 3,
  }));
  const benGua = {
    guaName: '既济',
    yaoList: base,
    fuShen: [
      { hostPosition: 2, fuLiuQin: '官鬼', fuNaJia: '戊辰', fuWuXing: '土' },
      { hostPosition: 3, fuLiuQin: '妻财', fuNaJia: '戊午', fuWuXing: '火' },
    ],
  };
  const changes = ['庚子水', '庚寅木', '庚辰土', '丁亥水', '丁酉金', '丁未土'];
  const zhiGua = {
    guaName: '随',
    yaoList: base.map((item, i) => ({
      ...item,
      yaoValue: '788778'[i] === '7' ? (7 as const) : (8 as const),
      isMoving: false,
      naJia: changes[i].slice(0, 2),
      wuXing: changes[i][2],
      liuQin: ['兄弟', '子孙', '官鬼', '兄弟', '父母', '官鬼'][i],
    })),
  };
  const host = render(
    <LiuyaoChart
      data={{
        benGua,
        zhiGua,
        dayKong: '子丑',
        ganZhiMonth: { gz: '壬辰' },
        ganZhiDay: { gz: '辛酉' },
      }}
    />,
  );
  expect(host.querySelector('.six-head')?.textContent).toMatch(
    /水火既济.*泽雷随/,
  );
  const rows = host.querySelectorAll('.six-row');
  expect(
    Array.from(rows, (r) => r.querySelector('.six-hidden')?.textContent),
  ).toEqual(['', '', '', '妻财戊午火', '', '']);
  expect(
    Array.from(
      rows,
      (r) => r.querySelector('[data-transformed=true]')?.textContent ?? '',
    ),
  ).toEqual(['', '', '阳爻兄弟 丁亥水', '阴爻官鬼 庚辰土', '', '']);
  expect(host.querySelector('[data-transformed=true] b')).toBeNull();
  expect(rows[0].nextElementSibling?.textContent).toContain('旬空');
  expect(rows[1].nextElementSibling?.textContent).toContain('月冲');
  expect(rows[5].nextElementSibling?.textContent).toContain('日冲');
});

it.each([1, 4, 5])(
  'uses the indicated scripture lines when %i positions change',
  (count) => {
    const benGua = {
      yaoList: lines.map((line, i) =>
        i < count ? { ...line, isMoving: true, yaoValue: 9 as const } : line,
      ),
      yaoCi: lines.map((x) => '本辞' + x.position),
    };
    const zhiGua = {
      yaoList: lines,
      yaoCi: lines.map((x) => '变辞' + x.position),
    };
    const host = render(
      <JingzhanChart
        data={{ method: 'dayan', benGua, zhiGua, dongYaoCount: count }}
      />,
    );
    expect(host.textContent).toContain('大衍法');
    expect(host.textContent).not.toContain('dayan');
    if (count === 1) {
      expect(host.textContent).toContain('本辞1');
      expect(host.textContent).not.toContain('变辞');
    } else {
      expect(host.textContent).not.toContain('本辞');
      expect(host.textContent).toContain('变辞6');
      expect(host.textContent?.includes('变辞5')).toBe(count === 4);
    }
  },
);
