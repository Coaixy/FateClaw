export function validChartDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const date = new Date(value + 'T00:00:00Z');
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}
export function positiveCastNumber(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n > 0;
}
/** Validate only active fields, after UI-only fields have been removed. */
export function chartInputIssue(
  skill: string,
  input: Record<string, unknown>,
): string | undefined {
  const { solarDate, datetime, hour, minute, method, numbers, horoscope } =
    input;
  if (solarDate !== undefined && !validChartDate(solarDate))
    return '日期不存在，请核对公历年月日。';
  if (datetime !== undefined) {
    if (typeof datetime !== 'string' || !validChartDate(datetime.slice(0, 10)))
      return '起卦日期无效，请核对公历年月日。';
    if (
      datetime.length !== 16 ||
      !/^\d{4}-\d{2}-\d{2}[ T](?:[01]\d|2[0-3]):[0-5]\d$/.test(datetime)
    )
      return '起卦时间无效，请使用 24 小时制，精确到分钟。';
  }
  if (
    hour !== undefined &&
    !(
      typeof hour === 'number' &&
      Number.isInteger(hour) &&
      hour >= 0 &&
      hour < 24
    )
  )
    return '小时请填写 0 至 23 的整数。';
  if (
    minute !== undefined &&
    !(
      typeof minute === 'number' &&
      Number.isInteger(minute) &&
      minute >= 0 &&
      minute < 60
    )
  )
    return '分钟请填写 0 至 59 的整数。';
  if (
    skill === 'ziwei-paipan' &&
    horoscope !== undefined &&
    (!horoscope ||
      typeof horoscope !== 'object' ||
      !('date' in horoscope) ||
      !validChartDate(horoscope.date))
  )
    return '请填写有效的运盘日期。';
  if (skill === 'liuren-paipan') {
    const clash =
      method === 'yuejiang'
        ? ['solarDate', 'hour', 'minute', 'timeMode', 'randomNumber']
        : ['shiChen', 'yueJiang', 'riGanZhi', 'yueLing'];
    if (clash.some((key) => input[key] !== undefined))
      return '古籍式与公历起课参数不能混用。';
  }
  if (skill === 'iching-paipan' || skill === 'jingzhan-paipan') {
    if (
      method === 'manual' &&
      (typeof input.yao !== 'string' || !/^[6789]{6}$/.test(input.yao))
    )
      return '请从初爻到上爻填写六位爻码，每位为 6、7、8 或 9。';
    if (input.yao !== undefined && method !== 'manual')
      return '传入爻码时请使用手动录入。';
    if (method === 'three' || method === 'array') {
      if (
        !Array.isArray(numbers) ||
        (method === 'three' ? numbers.length !== 3 : numbers.length < 2)
      )
        return method === 'three'
          ? '请填写三个正整数。'
          : '请填写至少两个正整数。';
      const wrong = numbers.findIndex((n) => !positiveCastNumber(n));
      if (wrong >= 0) return '第 ' + (wrong + 1) + ' 个数需要是正整数。';
    } else if (numbers !== undefined) return '请使用三数起卦或数字起卦。';
  }
}
