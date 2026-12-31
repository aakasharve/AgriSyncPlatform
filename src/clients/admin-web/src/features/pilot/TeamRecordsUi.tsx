/**
 * The small parts the Today buttons, the Team records page and its forms draw the same way (pilot measurement plan v2, T14;
 * approved picture of 15 Dec 2026): a farm cell, a form panel with its footer, a labelled field, a set of choices, the buttons.
 */
import { needsFarmCode } from '@/lib/farmNames';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { CARD, cx } from '@/features/mis/MisUi';

/** The farm page a farm cell opens when no name is at hand. */
export function farmPagePath(farmId: string): string {
  return `/farmer-health/${encodeURIComponent(farmId)}`;
}

/** A farm as a cell says it: its name, "All farms" for an item about no one farm, or "Open farm" (a link) when no name is at hand. */
export function FarmCell({ farmId, name }: { farmId: string | null; name: string | null }) {
  if (farmId === null) return <>All farms</>;
  // A name two farms share leads to the farm's own page, where the owner is named.
  if (name && needsFarmCode(name)) return <Link to={farmPagePath(farmId)} className="break-words text-sky-800 underline">{name}</Link>;
  if (name) return <span className="break-words">{name}</span>;
  return <Link to={farmPagePath(farmId)} className="font-semibold text-sky-800 underline">Open farm</Link>;
}

export const BTN_PRIMARY =
  'rounded-full bg-stone-900 px-3.5 py-1.5 text-caption font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50';
export const BTN_SECONDARY =
  'rounded-full bg-white px-3.5 py-1.5 text-caption font-semibold text-text-1 ring-1 ring-stone-300 disabled:cursor-not-allowed disabled:opacity-50';
export const BTN_LINK = 'text-caption font-semibold text-sky-800 underline disabled:cursor-not-allowed disabled:opacity-50';
export const INPUT =
  'w-full rounded-lg bg-white px-3 py-2 text-body text-text-1 ring-1 ring-stone-300 focus:ring-2 focus:ring-sky-600';

/** A field's label (with "(optional)" when it is), the control, and the hint under it. */
export function Field({ id, label, optional, hint, children }: {
  id: string; label: ReactNode; optional?: boolean; hint?: ReactNode; children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-caption font-semibold text-text-1">
        {label}{optional && <small className="ml-1 font-normal text-text-2">(optional)</small>}
      </label>
      {children}
      {hint && <p className="text-caption text-text-2">{hint}</p>}
    </div>
  );
}

/** One question answered by picking one of its choices (radio buttons, keyboard and screen-reader friendly). */
export function Choices<T extends string>({ name, legend, optional, options, value, onChange, hint, disabled }: {
  name: string;
  legend: ReactNode;
  optional?: boolean;
  options: readonly (readonly [T, string])[];
  value: T | null;
  onChange: (value: T) => void;
  hint?: ReactNode;
  disabled?: (value: T) => boolean;
}) {
  return (
    <fieldset className="flex flex-col gap-1.5" data-choices={name}>
      <legend className="text-caption font-semibold text-text-1">
        {legend}{optional && <small className="ml-1 font-normal text-text-2">(optional)</small>}
      </legend>
      <div className="flex flex-wrap gap-2">
        {options.map(([v, label]) => (
          <label
            key={v}
            className={cx(
              'flex cursor-pointer items-center gap-2 rounded-lg px-3 py-1.5 text-body ring-1',
              value === v ? 'bg-sky-50 ring-sky-600' : 'bg-white ring-stone-300',
              disabled?.(v) && 'cursor-not-allowed opacity-50',
            )}
          >
            <input type="radio" name={name} value={v} checked={value === v} disabled={disabled?.(v)} onChange={() => onChange(v)} />
            <span>{label}</span>
          </label>
        ))}
      </div>
      {hint && <p className="text-caption text-text-2">{hint}</p>}
    </fieldset>
  );
}

/** The warning line a free-text field carries where it matters. */
export function Warn({ children }: { children: ReactNode }) {
  return <p className="text-caption font-semibold text-amber-800" data-warn="true">{children}</p>;
}

/**
 * A form as the picture draws it: the panel head (title and the short line beside it), the fields, then the footer (its line,
 * Cancel and Save), and the status line that says why it was not saved. Save is off while the entry is being sent, and when
 * `saveDisabled` says there is nothing more to save (Cancel still closes the form).
 */
export function FormPanel({
  title, aside, footer, saveLabel = 'Save', sending, saveDisabled = false, message, onCancel, onSubmit, children, testId,
}: {
  title: string;
  aside: string;
  footer: ReactNode;
  saveLabel?: string;
  sending: boolean;
  saveDisabled?: boolean;
  message: string | null;
  onCancel: () => void;
  onSubmit: () => void;
  children: ReactNode;
  testId: string;
}) {
  return (
    <form
      className={cx(CARD, 'p-6')}
      data-form={testId}
      noValidate
      onSubmit={(e) => { e.preventDefault(); if (!sending && !saveDisabled) onSubmit(); }}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-stone-100 pb-3">
        <h3 className="text-h3 font-bold text-text-1">{title}</h3>
        <span className="text-caption text-text-2">{aside}</span>
      </div>
      <div className="mt-4 flex flex-col gap-4">{children}</div>
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-stone-100 pt-4">
        <p className="max-w-[640px] text-caption text-text-2">{footer}</p>
        <div className="flex gap-2">
          <button type="button" className={BTN_SECONDARY} onClick={onCancel} disabled={sending}>Cancel</button>
          <button type="submit" className={BTN_PRIMARY} disabled={sending || saveDisabled}>{sending ? 'Saving…' : saveLabel}</button>
        </div>
      </div>
      <p className="mt-2 min-h-[1.25rem] text-caption font-semibold text-red-700" role="status" data-form-message="true">{message ?? ''}</p>
    </form>
  );
}

/** "n of max characters" under a long text field. */
export function Counter({ value, max }: { value: string; max: number }) {
  return <p className="text-caption text-text-2">{value.length} of {max} characters</p>;
}
