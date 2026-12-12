import type { ReactNode } from 'react';
import { CircleCheck } from 'lucide-react';

/** Text inputs and selects. Taller with 16px text on phones (which also stops iOS zooming in on focus). */
export const inputClass =
  'h-12 w-full rounded-xl border border-input-border bg-input-bg px-3.5 text-base text-text placeholder:text-muted focus:border-accent focus:outline-none md:h-11 md:rounded-[10px] md:text-[14.5px]';

/** A labelled form field; `id` is the input's. */
export function Field({ id, label, hint, children }: { id: string; label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[13px] font-semibold">
        {label}
      </label>
      {children}
      {hint && <span className="text-[12.5px] leading-snug text-muted2">{hint}</span>}
    </div>
  );
}

/** A coloured message box: an error, or a success with a tick. */
export function Notice({ tone, role, children }: { tone: 'error' | 'ok'; role?: 'alert' | 'status'; children: ReactNode }) {
  return (
    <div
      role={role}
      className={`flex w-full items-center gap-2.5 rounded-[10px] px-3.5 py-3 text-[13.5px] ${tone === 'ok' ? 'bg-ok-bg font-medium text-ok-fg' : 'bg-err-bg text-err-fg'}`}
    >
      {tone === 'ok' && <CircleCheck size={18} aria-hidden className="flex-none" />}
      <span>{children}</span>
    </div>
  );
}

/** An on/off setting: a label (and hint) with a switch at the end of the row; the whole row toggles it. */
export function Switch({
  id,
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  hint?: ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChange(checked: boolean): void;
}) {
  return (
    <div className="flex items-start gap-3">
      <label htmlFor={id} className={`flex min-w-0 flex-1 flex-col gap-0.5 ${disabled ? '' : 'cursor-pointer'}`}>
        <span className="text-[14.5px] font-medium">{label}</span>
        {hint && <span className="text-[12.5px] leading-snug text-muted2">{hint}</span>}
      </label>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className="relative mt-0.5 h-[28px] w-[46px] flex-none rounded-full bg-input-border transition-colors aria-checked:bg-accent disabled:opacity-40 md:h-6 md:w-10"
      >
        <span
          aria-hidden
          className={`absolute top-[3px] left-[3px] h-[22px] w-[22px] rounded-full bg-white shadow-sm transition-transform md:h-[18px] md:w-[18px] ${
            checked ? 'translate-x-[18px] md:translate-x-4' : ''
          }`}
        />
      </button>
    </div>
  );
}
