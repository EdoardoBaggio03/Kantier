import { useEffect, useRef, useState } from 'react';

export interface NumericInputProps {
  value: number;
  onChange: (next: number) => void;
  min?: number;
  max?: number;
  step?: number;
  precision?: number;
  unit?: string;
  disabled?: boolean;
  className?: string;
  inputClassName?: string;
  placeholder?: string;
  selectOnFocus?: boolean;
  autoFocus?: boolean;
  onSubmit?: (committed: number) => void;
  'aria-label'?: string;
  id?: string;
}

function inferPrecision(step: number, explicit?: number): number {
  if (explicit !== undefined) return Math.max(0, Math.min(6, explicit));
  if (!Number.isFinite(step) || step <= 0) return 2;
  const s = step.toString();
  const dot = s.indexOf('.');
  if (dot === -1) return 2;
  return Math.max(2, s.length - dot - 1);
}

function roundToPrecision(n: number, precision: number): number {
  const factor = 10 ** precision;
  return Math.round(n * factor) / factor;
}

function formatNumericValue(value: number, precision: number): string {
  if (!Number.isFinite(value)) return '0';
  const rounded = roundToPrecision(value, precision);
  // Avoid "-0"
  return String(Object.is(rounded, -0) ? 0 : rounded);
}

function clampNumericValue(n: number, min?: number, max?: number): number {
  let out = n;
  if (min !== undefined && Number.isFinite(min)) out = Math.max(min, out);
  if (max !== undefined && Number.isFinite(max)) out = Math.min(max, out);
  return out;
}

/**
 * CAD-friendly numeric input using text + decimal inputMode.
 * Maintains a free-editable local draft while focused and commits clamped values
 * only on Enter, blur, or ArrowUp/ArrowDown — avoiding premature clamping,
 * scroll-wheel accidental changes, and empty Undo steps.
 */
export function NumericInput({
  value,
  onChange,
  min,
  max,
  step = 1,
  precision,
  unit,
  disabled = false,
  className,
  inputClassName,
  placeholder,
  selectOnFocus = false,
  autoFocus = false,
  onSubmit,
  'aria-label': ariaLabel,
  id,
}: NumericInputProps) {
  const effectivePrecision = inferPrecision(step, precision);
  const allowNegative = min === undefined || min < 0;

  const inputRef = useRef<HTMLInputElement | null>(null);
  const focusedRef = useRef(false);
  const cancelingRef = useRef(false);

  const [draft, setDraft] = useState<string>(() =>
    formatNumericValue(value, effectivePrecision),
  );

  // Sync external store updates (Undo/Redo, 2D/3D drags) only while not focused
  useEffect(() => {
    if (!focusedRef.current) {
      setDraft(formatNumericValue(value, effectivePrecision));
    }
  }, [value, effectivePrecision]);

  useEffect(() => {
    if (!autoFocus) return;
    const t = window.setTimeout(() => {
      inputRef.current?.focus();
      if (selectOnFocus) inputRef.current?.select();
    }, 15);
    return () => window.clearTimeout(t);
  }, [autoFocus, selectOnFocus]);

  const parseDraft = (raw: string): number | null => {
    const normalized = raw.trim().replace(',', '.');
    if (
      normalized === '' ||
      normalized === '-' ||
      normalized === '.' ||
      normalized === '-.'
    ) {
      return null;
    }
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : null;
  };

  const commitValue = (raw: string) => {
    const parsed = parseDraft(raw);
    if (parsed === null) {
      setDraft(formatNumericValue(value, effectivePrecision));
      return;
    }
    const clamped = roundToPrecision(
      clampNumericValue(parsed, min, max),
      effectivePrecision,
    );
    const clean = Object.is(clamped, -0) ? 0 : clamped;
    setDraft(formatNumericValue(clean, effectivePrecision));

    const currentNormalized = roundToPrecision(
      Number.isFinite(value) ? value : 0,
      effectivePrecision,
    );
    if (Math.abs(clean - currentNormalized) > 1e-6) {
      onChange(clean);
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const next = e.target.value;
    // Allow empty string, optional leading minus (when negative allowed), digits, and one decimal separator
    const pattern = allowNegative ? /^-?\d*[.,]?\d*$/ : /^\d*[.,]?\d*$/;
    if (next === '' || pattern.test(next)) {
      setDraft(next);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const parsed = parseDraft(draft);
      commitValue(draft);
      inputRef.current?.blur();
      if (onSubmit) {
        const committed =
          parsed !== null
            ? roundToPrecision(clampNumericValue(parsed, min, max), effectivePrecision)
            : value;
        onSubmit(Object.is(committed, -0) ? 0 : committed);
      }
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cancelingRef.current = true;
      setDraft(formatNumericValue(value, effectivePrecision));
      inputRef.current?.blur();
      return;
    }

    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const base = parseDraft(draft) ?? (Number.isFinite(value) ? value : 0);
      const delta = (e.shiftKey ? step * 10 : step) * (e.key === 'ArrowUp' ? 1 : -1);
      const next = roundToPrecision(
        clampNumericValue(base + delta, min, max),
        effectivePrecision,
      );
      const clean = Object.is(next, -0) ? 0 : next;
      setDraft(formatNumericValue(clean, effectivePrecision));
      const currentNormalized = roundToPrecision(
        Number.isFinite(value) ? value : 0,
        effectivePrecision,
      );
      if (Math.abs(clean - currentNormalized) > 1e-6) {
        onChange(clean);
      }
    }
  };

  const handleFocus = (e: React.FocusEvent<HTMLInputElement>) => {
    focusedRef.current = true;
    cancelingRef.current = false;
    if (selectOnFocus) {
      e.currentTarget.select();
    }
  };

  const handleBlur = () => {
    focusedRef.current = false;
    if (cancelingRef.current) {
      cancelingRef.current = false;
      setDraft(formatNumericValue(value, effectivePrecision));
      return;
    }
    commitValue(draft);
  };

  return (
    <div
      className={
        className ??
        'flex items-center border border-canvas-border bg-canvas-surface rounded-sm focus-within:border-ink-primary'
      }
    >
      <input
        ref={inputRef}
        id={id}
        type="text"
        inputMode="decimal"
        value={draft}
        disabled={disabled}
        placeholder={placeholder}
        aria-label={ariaLabel}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onFocus={handleFocus}
        onBlur={handleBlur}
        className={
          inputClassName ??
          'w-full bg-transparent px-2 py-1 font-mono text-xs text-ink-primary focus:outline-none tabular-nums disabled:opacity-50'
        }
      />
      {unit && (
        <span className="pr-2 font-mono text-[10px] text-ink-muted select-none shrink-0">
          {unit}
        </span>
      )}
    </div>
  );
}
