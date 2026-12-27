import {
  LunarHour,
  LunarSect2EightCharProvider,
  type SolarTime,
} from 'tyme4ts';
import { Type } from 'typebox';

export type PiEightCharProvider = 'default' | 'lunar_sect2';

export const eightCharProviderSchema = Type.Optional(
  Type.String({
    description:
      '八字流派：default 使用 tyme4ts 默认流派；lunar_sect2 使用 LunarSect2EightCharProvider。',
  }),
);

export interface PiGanZhiPillars {
  year: string;
  month: string;
  day: string;
  hour: string;
  eightChar: string;
}

export interface PiCalendarDetails {
  solar: string;
  lunar: string;
  solarTerm: string;
  gregorian: {
    year: number;
    month: number;
    day: number;
    hour: number;
    minute: number;
    second: number;
  };
  lunarDate: {
    year: number;
    month: number;
    day: number;
    hour: number;
    minute: number;
    second: number;
    isLeapMonth: boolean;
    monthWithLeap: number;
  };
  ganzhi: PiGanZhiPillars;
}

export function normalizeEightCharProvider(
  value: unknown,
): PiEightCharProvider {
  return value === 'lunar_sect2' ? 'lunar_sect2' : 'default';
}

export function withEightCharProvider<T>(
  provider: PiEightCharProvider,
  compute: () => T,
): T {
  const previous = LunarHour.provider;
  try {
    if (provider === 'lunar_sect2') {
      LunarHour.provider = new LunarSect2EightCharProvider();
    }
    return compute();
  } finally {
    LunarHour.provider = previous;
  }
}

export function isValidIanaTimeZone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

export function buildCalendarDetailsFromSolarTime(
  solarTime: SolarTime,
  provider: PiEightCharProvider,
): PiCalendarDetails {
  return withEightCharProvider(provider, () => {
    const lunarHour = solarTime.getLunarHour();
    const lunarDay = lunarHour.getLunarDay();
    const lunarMonth = lunarDay.getLunarMonth();
    const eightChar = lunarHour.getEightChar();
    return {
      solar: solarTime.toString(),
      lunar: lunarHour.toString(),
      solarTerm: solarTime.getTerm().toString(),
      gregorian: {
        year: solarTime.getYear(),
        month: solarTime.getMonth(),
        day: solarTime.getDay(),
        hour: solarTime.getHour(),
        minute: solarTime.getMinute(),
        second: solarTime.getSecond(),
      },
      lunarDate: {
        year: lunarDay.getYear(),
        month: lunarDay.getMonth(),
        day: lunarDay.getDay(),
        hour: lunarHour.getHour(),
        minute: lunarHour.getMinute(),
        second: lunarHour.getSecond(),
        isLeapMonth: lunarMonth.isLeap(),
        monthWithLeap: lunarMonth.getMonthValue(),
      },
      ganzhi: {
        year: eightChar.getYear().toString(),
        month: eightChar.getMonth().toString(),
        day: eightChar.getDay().toString(),
        hour: eightChar.getHour().toString(),
        eightChar: eightChar.getName(),
      },
    };
  });
}
