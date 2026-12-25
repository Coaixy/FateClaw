'use client';

import { Button } from './button';
import { Popover } from './popover';
import Link from 'next/link';
import { Check, ChevronDown, Search } from 'lucide-react';
import { useId, type ComponentProps, type ReactNode } from 'react';
import { cn } from '../../utils/chart/cn';

type IconProps = Omit<ComponentProps<'button'>, 'aria-label'> & {
  label: string;
};
export function IconButton({
  label,
  className,
  type = 'button',
  ...props
}: IconProps) {
  return (
    <button
      type={type}
      title={label}
      aria-label={label}
      className={cn('ui-icon', className)}
      {...props}
    />
  );
}

type RowContent = {
  icon?: ReactNode;
  trailing?: ReactNode;
  children: ReactNode;
};
function RowContent({ icon, trailing, children }: RowContent) {
  return (
    <>
      {icon && (
        <span className="ui-leading" aria-hidden="true">
          {icon}
        </span>
      )}
      <span className="ui-row-label">{children}</span>
      {trailing && <span className="ui-trailing">{trailing}</span>}
    </>
  );
}
export function ActionRow({
  icon,
  trailing,
  children,
  className,
  type = 'button',
  ...props
}: RowContent & ComponentProps<'button'>) {
  return (
    <button type={type} className={cn('ui-row', className)} {...props}>
      <RowContent icon={icon} trailing={trailing}>
        {children}
      </RowContent>
    </button>
  );
}
export function LinkRow({
  icon,
  trailing,
  children,
  className,
  ...props
}: RowContent & ComponentProps<typeof Link>) {
  return (
    <Link className={cn('ui-row', className)} {...props}>
      <RowContent icon={icon} trailing={trailing}>
        {children}
      </RowContent>
    </Link>
  );
}

export function Input({ className, ...props }: ComponentProps<'input'>) {
  return <input className={cn('ui-input', className)} {...props} />;
}
export function TextArea({ className, ...props }: ComponentProps<'textarea'>) {
  return <textarea className={cn('ui-input', className)} {...props} />;
}

export function FieldLabel({
  title,
  required,
}: {
  title: string;
  required?: boolean;
}) {
  return (
    <span className="ui-label">
      {title}
      {required && <span aria-hidden="true"> *</span>}
    </span>
  );
}

export interface Option<T extends string = string> {
  value: T;
  label: string;
  hint?: string;
}
interface ChoiceProps<T extends string> {
  title: string;
  required?: boolean;
  description?: string;
  value: T | undefined;
  options: readonly Option<T>[];
  onChange: (value: T) => void;
  hideTitle?: boolean;
}

// A real radio group supports tab, arrow keys and screen readers without a
// second, platform-specific menu. Long labels wrap inside their own cell.
export function ChoiceGroup<T extends string>({
  title,
  required,
  description,
  value,
  options,
  onChange,
  hideTitle,
}: ChoiceProps<T>) {
  const name = useId();
  const index = options.findIndex((option) => option.value === value);
  const segmented = options.length >= 2 && options.length <= 3;
  return (
    <fieldset className="ui-field">
      <legend className={hideTitle ? 'sr-only' : undefined}>
        <FieldLabel title={title} required={required} />
      </legend>
      <div
        className={segmented ? 'ui-choices ui-segmented' : 'ui-choices'}
        data-count={options.length}
      >
        {segmented && index >= 0 && (
          <i
            className="ui-indicator"
            aria-hidden="true"
            style={{ transform: 'translateX(' + index * 100 + '%)' }}
          />
        )}
        {options.map((option) => (
          <label key={option.value} title={option.hint} className="ui-option">
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={option.value === value}
              required={required}
              onChange={() => onChange(option.value)}
            />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
      {description && <p className="ui-hint">{description}</p>}
    </fieldset>
  );
}

// Longer sets expand in the scrollable form. They cannot float above the
// dialog header or below a mobile keyboard.
export function OptionPicker({
  title,
  required,
  description,
  value,
  placeholder,
  options,
  onChange,
}: Omit<ChoiceProps<string>, 'onChange'> & {
  placeholder?: string;
  onChange: (value: string | undefined) => void;
}) {
  const selected = options.find((item) => item.value === value);
  const choices = placeholder
    ? [{ value: '', label: placeholder }, ...options]
    : options;
  return (
    <div className="ui-field">
      <FieldLabel title={title} required={required} />
      <details
        className="ui-picker"
        onKeyDown={(e) => {
          if (e.key === 'Escape' && e.currentTarget.open) {
            e.preventDefault();
            e.stopPropagation();
            e.currentTarget.open = false;
            e.currentTarget.querySelector('summary')?.focus();
          }
        }}
      >
        <summary
          aria-label={title + ' · ' + (selected?.label ?? placeholder ?? '')}
        >
          <span>{selected?.label ?? placeholder}</span>
          <ChevronDown size={16} />
        </summary>
        <div role="group" aria-label={title} className="ui-picker-list">
          {choices.map((option) => (
            <ActionRow
              key={option.value}
              aria-pressed={option.value === (value ?? '')}
              trailing={
                option.value === (value ?? '') ? <Check size={16} /> : null
              }
              onClick={(event) => {
                const root = event.currentTarget.closest('details');
                if (root) {
                  root.open = false;
                  root.querySelector('summary')?.focus();
                }
                onChange(option.value || undefined);
              }}
            >
              {option.label}
            </ActionRow>
          ))}
        </div>
      </details>
      {description && <p className="ui-hint">{description}</p>}
    </div>
  );
}

export function SheetActions({ children }: { children: ReactNode }) {
  return <div className="ui-actions">{children}</div>;
}

export function PreferenceRow<T extends string>({
  icon,
  label,
  ariaLabel,
  value,
  options,
  onChange,
}: {
  icon: ReactNode;
  label: string;
  ariaLabel?: string;
  value: T;
  options: readonly Option<T>[];
  onChange: (value: T) => void;
}) {
  const selected = options.find((option) => option.value === value);
  return (
    <div className="ui-preference">
      <Popover
        label={ariaLabel ?? label}
        title={label}
        compact
        trigger={
          <>
            <span className="ui-preference-name">
              {icon}
              {label}
            </span>
            <span className="ui-preference-value">
              {selected?.label}
              <ChevronDown size={16} />
            </span>
          </>
        }
      >
        {(close) =>
          options.map((option) => (
            <ActionRow
              key={option.value}
              aria-pressed={value === option.value}
              trailing={value === option.value ? <Check size={16} /> : null}
              onClick={() => {
                onChange(option.value);
                close();
              }}
            >
              {option.label}
            </ActionRow>
          ))
        }
      </Popover>
    </div>
  );
}

export function SearchField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (text: string) => void;
}) {
  return (
    <label className="ui-search">
      <Search size={17} aria-hidden="true" />
      <input
        type="search"
        placeholder={label}
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
    </label>
  );
}

export function FilterGroup<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string;
  value: T;
  options: readonly Option<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <div className="ui-filters" role="group" aria-label={label}>
      {options.map((item) => (
        <button
          key={item.value}
          type="button"
          aria-pressed={item.value === value}
          disabled={disabled}
          onClick={() => onChange(item.value)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

export function Pagination({
  page,
  pages,
  previousLabel,
  nextLabel,
  onChange,
}: {
  page: number;
  pages: number;
  previousLabel: string;
  nextLabel: string;
  onChange: (page: number) => void;
}) {
  if (pages <= 1) return null;
  return (
    <nav className="ui-pagination">
      <Button
        type="button"
        variant="ghost"
        disabled={page <= 1}
        onClick={() => onChange(page - 1)}
      >
        {previousLabel}
      </Button>
      <span className="ui-muted" aria-live="polite">
        {page} / {pages}
      </span>
      <Button
        type="button"
        variant="ghost"
        disabled={page >= pages}
        onClick={() => onChange(page + 1)}
      >
        {nextLabel}
      </Button>
    </nav>
  );
}
