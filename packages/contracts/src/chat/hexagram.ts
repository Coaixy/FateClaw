import type { SessionBoardContext } from '../agent/index.js';

type Line = {
  position: number;
  yaoValue: number;
  shiYing?: string;
  isMoving: boolean;
};
type Gua = { guaName?: string; yaoList?: Line[] };

const trigram: Record<string, string> = {
  '111': '天',
  '110': '泽',
  '101': '火',
  '100': '雷',
  '011': '风',
  '010': '水',
  '001': '山',
  '000': '地',
};

export function hexagramName(raw: unknown) {
  if (!raw || typeof raw !== 'object') return '';
  const { guaName, yaoList } = raw as Gua;
  if (typeof guaName !== 'string') return '';
  if (
    !Array.isArray(yaoList) ||
    yaoList.length !== 6 ||
    !guaName ||
    guaName.length > 2
  )
    return guaName;
  const lines = yaoList
    .slice()
    .sort((a, b) => (a?.position ?? 0) - (b?.position ?? 0))
    .map((line) => Number(line?.yaoValue) % 2)
    .join('');
  const upper = trigram[lines.slice(3)],
    lower = trigram[lines.slice(0, 3)];
  if (!upper || !lower) return guaName;
  return upper === lower ? guaName + '为' + upper : upper + lower + guaName;
}

const methodNames = {
  coins: '电子摇卦',
  lueshifa: '略筮法',
  dayan: '大衍法',
  three: '三数起卦',
  manual: '手动录入',
  array: '数字起卦',
  time: '时间起卦',
};
const positions = ['初爻', '二爻', '三爻', '四爻', '五爻', '上爻'];

export function castMethodName(value: unknown) {
  return typeof value === 'string' && Object.hasOwn(methodNames, value)
    ? methodNames[value as keyof typeof methodNames]
    : undefined;
}

/** With four or five changes the engine's reading uses the stationary
 * positions in the changed hexagram. Positions in the engine are 1-based. */
export function jingzhanLines(moving: readonly number[]) {
  const changed = moving.length === 4 || moving.length === 5;
  return {
    changed,
    positions: changed
      ? [1, 2, 3, 4, 5, 6].filter((n) => !moving.includes(n))
      : moving,
  };
}

function movingValue(value: string) {
  return value === '6' || value === '9';
}

export function movingLineNames(code: string) {
  return Array.from(code).flatMap((v, i) =>
    movingValue(v) ? [positions[i]] : [],
  );
}

/** Only an official board can attest to a cast. A pasted document, a previous
 * answer or a six-digit string in chat is never a source for this receipt. */
export function readHexagram(board?: SessionBoardContext) {
  if (
    board?.source !== 'official_paipan' ||
    (board.skill !== 'iching-paipan' && board.skill !== 'jingzhan-paipan')
  )
    return;
  const data = board.artifactData as
    | {
        method?: string;
        castSource?: string;
        castNumbers?: number[];
        yaoString?: string;
        dongYaoCount?: number;
        benGua?: Gua;
        zhiGua?: Gua;
      }
    | undefined;
  const code = data?.yaoString;
  const rows = data?.benGua?.yaoList;
  if (
    typeof code !== 'string' ||
    code.length !== 6 ||
    !Array.from(code).every((value) => '6789'.includes(value)) ||
    !Array.isArray(rows) ||
    rows.length !== 6 ||
    !data?.benGua?.guaName
  )
    return;
  if (rows.some((row) => !Number.isInteger(row?.position))) return;
  const ordered = rows.slice().sort((a, b) => a.position - b.position);
  if (
    !ordered.every(
      (line, i) =>
        line.position === i + 1 &&
        line.yaoValue === Number(code[i]) &&
        line.isMoving === movingValue(code[i]),
    )
  )
    return;
  const moving = movingLineNames(code);
  if (moving.length !== data.dongYaoCount) return;
  const name = hexagramName(data.benGua);
  const changed = moving.length ? hexagramName(data.zhiGua) : undefined;
  if (!name) return;
  if (moving.length) {
    const lines = data.zhiGua?.yaoList;
    if (
      !changed ||
      !Array.isArray(lines) ||
      lines.length !== 6 ||
      !ordered.every((line) => {
        const transformed = lines.find((v) => v?.position === line.position);
        const expected =
          line.yaoValue === 6 ? 7 : line.yaoValue === 9 ? 8 : line.yaoValue;
        return transformed?.yaoValue === expected;
      })
    )
      return;
  }
  const shi = ordered.filter((line) => line.shiYing === '世');
  const ying = ordered.filter(
    (line) => line.shiYing === '应' || line.shiYing === '應',
  );
  if (shi.length !== 1 || ying.length !== 1) return;
  return {
    method: castMethodName(data.castSource ?? data.method),
    ...(Array.isArray(data.castNumbers)
      ? { castNumbers: data.castNumbers }
      : {}),
    code,
    name,
    changed,
    moving,
    shi: positions[shi[0].position - 1],
    ying: positions[ying[0].position - 1],
    liuyao: board.skill === 'iching-paipan',
  };
}

export type Hexagram = NonNullable<ReturnType<typeof readHexagram>>;

export function describeHexagram(cast: Hexagram) {
  const { method, code, name, changed, moving, shi, ying, liuyao } = cast;
  return [
    method ? '起卦方式为' + method + '。' : '',
    cast.castNumbers?.length
      ? '原始报数为 ' + cast.castNumbers.join('、') + '。'
      : '',
    '爻码自下而上为 ' + code + '。本卦为' + name + '。',
    // Spell out each verified position. The formatter displays its rows
    // top-down, whereas the compact cast code starts at the bottom.
    positions
      .map(
        (position, i) =>
          position +
          '=' +
          code[i] +
          (movingValue(code[i]) ? '（动）' : '（静）'),
      )
      .join('、') + '。',
    moving.length
      ? '变卦为' +
        changed +
        '。共 ' +
        moving.length +
        ' 个动爻，' +
        moving.join('、') +
        '发动。' +
        (moving.length < 6 ? '其余 ' + (6 - moving.length) + ' 爻静。' : '')
      : '本盘为静卦，六爻均无发动，不另列变卦。',
    liuyao ? '本卦世在' + shi + '，应在' + ying + '。' : '',
  ].join('');
}
