export type ChartIntent =
  | {
      kind: 'create';
      skill: 'iching-paipan' | 'qimen-paipan';
      input: Record<string, unknown>;
    }
  | { kind: 'clarify'; field: 'method' | 'numbers' | 'year'; values: number[] }
  | { kind: 'discuss' };

const discuss = { kind: 'discuss' } as const;
const six = 'iching-paipan';
const qi = 'qimen-paipan';

// Only unambiguous commands can authorize a write. A question, a quotation, a
// conditional or an example must never act as consent to draw a random chart.
export function parseChartIntent(content: string): ChartIntent {
  if (content.length > 500) return discuss;
  const text = content
    .normalize('NFKC')
    .trim()
    .replaceAll('門', '门')
    .replaceAll('數', '数')
    .replaceAll('盤', '盘')
    .replaceAll('鳴', '鸣')
    .replaceAll('轉', '转')
    .replaceAll('隨機', '随机')
    .replaceAll('現在', '现在')
    .replaceAll('時', '时');
  if (
    /不要|不用|不想|别起|別起|取消|不必|不需要|先不|算了|放弃|暂缓|如果|假如|比如|例如|举例|示例|什么意思|是什么|教学|教程|模拟|假设|上次|刚才|已经|[“”「」"`]/.test(
      text,
    )
  )
    return discuss;
  if (/如何|怎么|能否|是否|能不能/.test(text.split(/[,。]?问|[,。]?問/)[0]))
    return discuss;
  const command = text.replace(
    /^(?:请|請)?(?:你)?(?:帮我|幫我|给我|給我|替我|为我|我想|想)?\s*/,
    '',
  );
  const numbers = command.match(
    /^(?:用|按)?六爻[,:\s]*(?:报数|報数|三数起卦|起卦报数)[,:\s]*([\d\s,、]*)(.*)$/,
  );
  if (numbers) {
    const raw = numbers[1]
      .trim()
      .split(/[\s,、]+/)
      .filter(Boolean);
    if (
      !/^(?:$|[。！？?!]|问|問|看|占|测|測|想|求|起|算|关于|帮)/.test(
        numbers[2],
      )
    )
      return discuss;
    if (
      raw.some((n) => !/^\d{1,9}$/.test(n) || Number(n) < 1) ||
      raw.length > 3
    )
      return discuss;
    if (raw.length === 3)
      return {
        kind: 'create',
        skill: six,
        input: { method: 'three', numbers: raw.map(Number) },
      };
    return { kind: 'clarify', field: 'numbers', values: raw.map(Number) };
  }
  const manual = command.match(
    /^(?:我自己摇的[,\s]*)?(?:六爻[,\s]*)?(?:从)?初爻到上爻(?:是|为|:)?\s*([6789]{6})(?=$|[\s,。])/,
  );
  if (manual)
    return {
      kind: 'create',
      skill: six,
      input: { method: 'manual', yao: manual[1] },
    };
  const random = command.match(
    /^(?:重新|再|另)?(?:用|按)?(?:六爻)?(大衍|略筮)(?:法)?(?:随机)?(?:另|重|再)?起(?:一|个|一個|一个)?卦(?=$|[。!,\s]|问|看|占|测)/,
  );
  if (random)
    return {
      kind: 'create',
      skill: six,
      input: { method: random[1] === '大衍' ? 'dayan' : 'lueshifa' },
    };
  if (
    /^(?:起(?:一|个)?卦|(?:用)?六爻(?:起卦|看看|看一下|测|占))/.test(command) &&
    !/(大衍|摇|报数|时间|手动|指定|卦象|[0-9])/.test(command)
  )
    return { kind: 'clarify', field: 'method', values: [] };
  const qm = command.match(
    /^(?:按|用)?(现在|当前时间|此刻|(?:(\d{4})\s*(?:年|-)\s*)?(\d{1,2})(?:月|-)(\d{1,2})日?\s*(\d{1,2})(?:点|时|:)(?:(\d{1,2})分?)?)\s*起(?:个|一个|一局)?(奇门(?:遁甲)?(?:转盘|鸣法飞盘|局)?|鸣法飞盘)(?=$|[。!,\s]|问|看|占|测)/,
  );
  if (qm) {
    const panType = qm[7].includes('鸣法') ? '鸣法' : '转盘';
    if (!qm[3]) return { kind: 'create', skill: qi, input: { panType } };
    if (!qm[2]) return { kind: 'clarify', field: 'year', values: [] };
    const solarDate =
      qm[2] + '-' + qm[3].padStart(2, '0') + '-' + qm[4].padStart(2, '0');
    const when = Date.parse(solarDate + 'T00:00:00Z');
    const hour = Number(qm[5]),
      minute = Number(qm[6] ?? 0);
    if (
      hour > 23 ||
      minute > 59 ||
      !Number.isFinite(when) ||
      new Date(when).toISOString().slice(0, 10) !== solarDate
    )
      return discuss;
    return {
      kind: 'create',
      skill: qi,
      input: { panType, solarDate, hour, minute },
    };
  }
  return discuss;
}
