'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';

import { messages } from './messages';

export type Locale = keyof typeof messages;
type Messages = typeof messages;
type MessageTree = Messages[Locale];
type Primitive = string | number | boolean | null | undefined;

const DEFAULT_LOCALE: Locale = 'zh-CN';
const STORAGE_KEY = 'fateclaw:locale';

export const LOCALE_OPTIONS: readonly {
  value: Locale;
  labelKey: 'language.zhCN' | 'language.zhTW' | 'language.en';
  htmlLang: string;
}[] = [
  { value: 'zh-CN', labelKey: 'language.zhCN', htmlLang: 'zh-CN' },
  { value: 'zh-TW', labelKey: 'language.zhTW', htmlLang: 'zh-TW' },
  { value: 'en', labelKey: 'language.en', htmlLang: 'en' },
];

interface I18nContextValue {
  locale: Locale;
  htmlLang: string;
  setLocale: (locale: Locale) => void;
  t: (key: string, params?: Record<string, Primitive>) => string;
  formatDate: (
    value: string | number | Date,
    options?: Intl.DateTimeFormatOptions,
  ) => string;
  formatNumber: (
    value: number,
    options?: Intl.NumberFormatOptions,
  ) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

function isLocale(value: string | null): value is Locale {
  return value === 'zh-CN' || value === 'zh-TW' || value === 'en';
}

function getInitialLocale(): Locale {
  if (typeof window === 'undefined') {
    return DEFAULT_LOCALE;
  }

  const stored = window.localStorage.getItem(STORAGE_KEY);
  if (isLocale(stored)) {
    return stored;
  }

  const preferred = window.navigator.languages.find((language) =>
    language.toLowerCase().startsWith('zh-tw'),
  );
  if (preferred) {
    return 'zh-TW';
  }

  const english = window.navigator.languages.find((language) =>
    language.toLowerCase().startsWith('en'),
  );
  return english ? 'en' : DEFAULT_LOCALE;
}

function resolveMessage(tree: MessageTree, key: string): string | null {
  let cursor: unknown = tree;
  for (const segment of key.split('.')) {
    if (!cursor || typeof cursor !== 'object') {
      return null;
    }
    cursor = (cursor as Record<string, unknown>)[segment];
  }
  return typeof cursor === 'string' ? cursor : null;
}

function interpolate(
  template: string,
  params?: Record<string, Primitive>,
): string {
  if (!params) {
    return template;
  }

  return template.replace(/\{(\w+)\}/g, (match, name) => {
    const value = params[name];
    return value === null || value === undefined ? match : String(value);
  });
}

function localeToHtmlLang(locale: Locale): string {
  return (
    LOCALE_OPTIONS.find((option) => option.value === locale)?.htmlLang ??
    DEFAULT_LOCALE
  );
}

export function I18nProvider({
  children,
  locale: fixedLocale,
}: {
  children: React.ReactNode;
  locale?: Locale;
}) {
  const [selectedLocale, setLocaleState] = useState<Locale>();
  const locale = fixedLocale ?? selectedLocale ?? DEFAULT_LOCALE;

  useEffect(() => {
    if (fixedLocale === undefined) setLocaleState(getInitialLocale());
  }, [fixedLocale]);

  const htmlLang = localeToHtmlLang(locale);

  useEffect(() => {
    if (fixedLocale !== undefined || selectedLocale === undefined) return;
    document.documentElement.lang = htmlLang;
    document.documentElement.dataset.locale = locale;
    window.localStorage.setItem(STORAGE_KEY, locale);
  }, [fixedLocale, htmlLang, locale, selectedLocale]);

  const setLocale = useCallback((nextLocale: Locale) => {
    setLocaleState(nextLocale);
  }, []);

  const t = useCallback(
    (key: string, params?: Record<string, Primitive>) => {
      const template =
        resolveMessage(messages[locale], key) ??
        resolveMessage(messages[DEFAULT_LOCALE], key) ??
        key;
      return interpolate(template, params);
    },
    [locale],
  );

  const formatDate = useCallback(
    (value: string | number | Date, options?: Intl.DateTimeFormatOptions) => {
      const date = value instanceof Date ? value : new Date(value);
      if (Number.isNaN(date.getTime())) return '';
      return new Intl.DateTimeFormat(htmlLang, options).format(date);
    },
    [htmlLang],
  );

  const formatNumber = useCallback(
    (value: number, options?: Intl.NumberFormatOptions) =>
      new Intl.NumberFormat(htmlLang, options).format(value),
    [htmlLang],
  );

  const contextValue = useMemo<I18nContextValue>(
    () => ({
      locale,
      htmlLang,
      setLocale,
      t,
      formatDate,
      formatNumber,
    }),
    [formatDate, formatNumber, htmlLang, locale, setLocale, t],
  );

  return <I18nContext value={contextValue}>{children}</I18nContext>;
}

export function useI18n(): I18nContextValue {
  const context = useContext(I18nContext);
  if (!context) {
    throw new Error('useI18n must be used within I18nProvider');
  }
  return context;
}
