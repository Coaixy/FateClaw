'use client';

import type { ComponentType, ReactNode } from 'react';

export type PaipanSkillId =
  | 'bazi-paipan'
  | 'ziwei-paipan'
  | 'iching-paipan'
  | 'jingzhan-paipan'
  | 'meihua-paipan'
  | 'liuren-paipan'
  | 'qimen-paipan';

export interface PaipanFlowChange {
  path: string[];
  value: unknown;
}

export interface ChoiceGridOption {
  value: string;
  label: string;
  hint?: string;
}

export interface PaipanFlowFieldKit {
  DateField: ComponentType<{
    title: string;
    description?: string;
    required?: boolean;
    value: string;
    onChange: (value: string | undefined) => void;
  }>;
  TimeField: ComponentType<{
    title: string;
    description?: string;
    required?: boolean;
    hour: unknown;
    minute: unknown;
    onChange: (next: { hour?: number; minute?: number }) => void;
  }>;
  DateTimeField: ComponentType<{
    title: string;
    description?: string;
    required?: boolean;
    value: unknown;
    onChange: (value: string | undefined) => void;
  }>;
  ChoiceGrid: ComponentType<{
    title: string;
    description?: string;
    required?: boolean;
    value: string | undefined;
    options: ChoiceGridOption[];
    onChange: (value: string) => void;
  }>;
  SelectField: ComponentType<{
    title: string;
    description?: string;
    required?: boolean;
    value: string | undefined;
    placeholder?: string;
    options: ChoiceGridOption[];
    onChange: (value: string | undefined) => void;
  }>;
  FieldTextInput: ComponentType<{
    title: string;
    required?: boolean;
    description?: string;
    value: string;
    placeholder?: string;
    onChange: (value: string | undefined) => void;
  }>;
}

export interface PaipanFlowHelpers {
  getValueAtPath: (source: Record<string, unknown>, path: string[]) => unknown;
  normalizeGenderValue: (value: unknown) => '男' | '女' | undefined;
  getCurrentLocalDateParts: () => {
    date: string;
    hour: number;
    minute: number;
    dateTime: string;
  };
  fromDateTimeLocalValue: (value: string) => string | undefined;
  formatArrayInputValue: (value: unknown) => string;
  parseDelimitedArrayInput: (
    raw: string,
    itemType: 'integer' | 'number' | string,
  ) => unknown[] | undefined;
}

export interface PaipanFlowProps {
  draft: Record<string, unknown>;
  fieldKit: PaipanFlowFieldKit;
  helpers: PaipanFlowHelpers;
  onChange: (path: string[], value: unknown) => void;
  onManyChanges: (changes: PaipanFlowChange[]) => void;
  finalContent?: ReactNode;
}

export type PaipanFlowComponent = ComponentType<PaipanFlowProps>;
