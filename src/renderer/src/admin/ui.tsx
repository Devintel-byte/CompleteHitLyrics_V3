import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import * as RDialog from '@radix-ui/react-dialog';
import * as RSelect from '@radix-ui/react-select';
import * as RSwitch from '@radix-ui/react-switch';
import * as RTooltip from '@radix-ui/react-tooltip';
import { CaretDown, Check, Warning, XCircle } from '@phosphor-icons/react';
import type { IpcResult } from '@shared/ipc';
import type { ValidationIssue } from '@shared/content';
import { ApiError, unwrap } from '../lib/api';

export const admin = () => window.cthAdmin;

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(' ');
}

// ------------------------------------------------------------------ settings changes
/**
 * Lets a section tell the shell that saved settings changed, so the dashboard can re-read them and
 * re-apply the theme. Without this the shell keeps showing the theme it loaded at start-up.
 */
const SettingsCtx = createContext<{ changed(): void }>({ changed: () => undefined });
export const useSettingsChanged = () => useContext(SettingsCtx).changed;
export function SettingsProvider({ onChanged, children }: { onChanged(): void; children: ReactNode }) {
  const value = useMemo(() => ({ changed: onChanged }), [onChanged]);
  return <SettingsCtx.Provider value={value}>{children}</SettingsCtx.Provider>;
}

// ------------------------------------------------------------------ notices
interface Notice { id: number; kind: 'ok' | 'error' | 'info'; text: string }
const NoticeCtx = createContext<{ push(kind: Notice['kind'], text: string): void }>({ push: () => undefined });
export const useNotice = () => useContext(NoticeCtx);

export function NoticeProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Notice[]>([]);
  const push = useCallback((kind: Notice['kind'], text: string) => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, kind, text }]);
    setTimeout(() => setItems((x) => x.filter((n) => n.id !== id)), kind === 'error' ? 10000 : 5000);
  }, []);
  return (
    <NoticeCtx.Provider value={{ push }}>
      <RTooltip.Provider delayDuration={400}>{children}</RTooltip.Provider>
      <div className="pointer-events-none fixed bottom-5 right-5 z-[80] flex w-[26rem] max-w-[90vw] flex-col gap-2" aria-live="polite">
        {items.map((n) => (
          <div key={n.id} role={n.kind === 'error' ? 'alert' : 'status'} data-testid={`notice-${n.kind}`}
            className={cx('notice', `notice-${n.kind}`)}>
            {n.text}
          </div>
        ))}
      </div>
    </NoticeCtx.Provider>
  );
}

/** Runs an operation and reports its real outcome. Returns the data or null on failure. */
export function useRun() {
  const { push } = useNotice();
  const [busy, setBusy] = useState(false);
  const run = useCallback(async <T,>(p: () => Promise<IpcResult<T>>, okText?: string | ((d: T) => string)): Promise<T | null> => {
    setBusy(true);
    try {
      const data = await unwrap(p());
      if (okText) push('ok', typeof okText === 'function' ? okText(data) : okText);
      return data;
    } catch (e) {
      push('error', e instanceof ApiError ? e.message : String(e));
      return null;
    } finally {
      setBusy(false);
    }
  }, [push]);
  return { run, busy };
}

export function useLoad<T>(load: () => Promise<IpcResult<T>>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      setData(await unwrap(load()));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { void reload(); }, [reload]);
  return { data, error, reload, setData };
}

// ------------------------------------------------------------------ primitives
type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';

export function Button({ variant = 'primary', className, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  return (
    <button type="button" {...p}
      className={cx('btn', variant === 'secondary' && 'btn-secondary', variant === 'danger' && 'btn-danger', variant === 'ghost' && 'btn-ghost', className)} />
  );
}

/**
 * A band of the console. `title` is a heading, not a label, so there is no eyebrow above it and no
 * decorative icon beside it.
 */
export function Card({ title, actions, children, className, footnote }: {
  title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; footnote?: ReactNode;
}) {
  return (
    <section className={cx('panel', className)}>
      {(title || actions) && (
        <header className="panel-head">
          {title && <h2 className="h-section text-[1.05rem]">{title}</h2>}
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className="panel-body">{children}</div>
      {footnote && <footer className="border-t-2 border-line px-[1.1rem] py-2 text-xs text-ink-faint">{footnote}</footer>}
    </section>
  );
}

export function Field({ label, hint, error, children, className }: { label: string; hint?: ReactNode; error?: string | null; children: ReactNode; className?: string }) {
  return (
    <label className={cx('flex flex-col gap-1.5 text-sm', className)}>
      <span className="font-semibold text-ink">{label}</span>
      {children}
      {hint && <span className="text-xs leading-snug text-ink-faint">{hint}</span>}
      {error && <span className="text-xs font-bold text-bad">{error}</span>}
    </label>
  );
}

/** Kept for the sections that pass it to a native select or input. */
export const inputCls = 'field-input';

export function TextInput(p: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...p} className={cx('field-input', p.className)} />;
}

export function NumberInput({ value, onChange, min, max, step = 1, ...rest }: { value: number; onChange(v: number): void; min?: number; max?: number; step?: number } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  return (
    <input {...rest} type="number" inputMode="decimal" className="field-input tabular" value={text} min={min} max={max} step={step}
      onChange={(e) => { setText(e.target.value); const n = Number(e.target.value); if (e.target.value !== '' && Number.isFinite(n)) onChange(n); }}
      onBlur={() => setText(String(value))} />
  );
}

/** Radix Switch, skinned. The hidden input keeps `data-testid` clickable for tests and keyboards. */
export function Toggle({ checked, onChange, label, testId, hint }: { checked: boolean; onChange(v: boolean): void; label: string; testId?: string; hint?: string }) {
  return (
    <div className="flex items-start gap-3">
      <RSwitch.Root checked={checked} onCheckedChange={onChange} className="switch-track mt-0.5" id={testId} data-testid={testId} aria-label={label}>
        <RSwitch.Thumb className="switch-thumb" />
      </RSwitch.Root>
      <label htmlFor={testId} className="cursor-pointer select-none text-sm leading-tight">
        <span className="font-semibold text-ink">{label}</span>
        {hint && <span className="mt-0.5 block text-xs font-normal text-ink-faint">{hint}</span>}
      </label>
    </div>
  );
}

/** A labelled slider. Native on purpose: the right control here, and what the tests drive. */
export function Slider({ label, value, min, max, step, onChange, format, testId }: {
  label: string; value: number; min: number; max: number; step: number; onChange(v: number): void; format?(v: number): string; testId?: string;
}) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="flex items-baseline justify-between gap-2">
        <span className="font-semibold text-ink">{label}</span>
        <span className="tabular text-xs font-bold text-brand">{format ? format(value) : value}</span>
      </span>
      <input type="range" value={value} min={min} max={max} step={step}
        onChange={(e) => onChange(Number(e.target.value))} data-testid={testId} aria-label={label} />
    </label>
  );
}

export function ColorInput({ label, value, onChange, note, testId }: { label: string; value: string; onChange(v: string): void; note?: string; testId?: string }) {
  return (
    <label className="flex items-center gap-3 text-sm">
      <input type="color" value={value} onChange={(e) => onChange(e.target.value.toUpperCase())} data-testid={testId} aria-label={label} />
      <span className="flex min-w-0 flex-col leading-tight">
        <span className="truncate font-semibold text-ink">{label}</span>
        <span className="tabular text-xs text-ink-faint">{note ?? value.toUpperCase()}</span>
      </span>
    </label>
  );
}

/** Radix Select, skinned. Used where the choice benefits from rich rows. */
export function Select<T extends string>({ value, onChange, items, placeholder, disabled, testId, label }: {
  value: T; onChange(v: T): void; items: { value: T; label: string; note?: string }[]; placeholder?: string; disabled?: boolean; testId?: string; label?: string;
}) {
  return (
    <RSelect.Root value={value} onValueChange={(v) => onChange(v as T)} disabled={disabled}>
      <RSelect.Trigger className="field-input flex items-center justify-between gap-2 text-left disabled:cursor-not-allowed" data-testid={testId} aria-label={label}>
        <RSelect.Value placeholder={placeholder} />
        <RSelect.Icon><CaretDown size={16} /></RSelect.Icon>
      </RSelect.Trigger>
      <RSelect.Portal>
        <RSelect.Content position="popper" sideOffset={4} className="select-content">
          <RSelect.Viewport>
            {items.map((i) => (
              <RSelect.Item key={i.value} value={i.value} className="select-item">
                <RSelect.ItemIndicator><Check size={14} /></RSelect.ItemIndicator>
                <RSelect.ItemText>{i.label}</RSelect.ItemText>
                {i.note && <span className="ml-auto text-xs opacity-70">{i.note}</span>}
              </RSelect.Item>
            ))}
          </RSelect.Viewport>
        </RSelect.Content>
      </RSelect.Portal>
    </RSelect.Root>
  );
}

export function Tip({ text, children }: { text: string; children: ReactNode }) {
  return (
    <RTooltip.Root>
      <RTooltip.Trigger asChild>{children}</RTooltip.Trigger>
      <RTooltip.Portal>
        <RTooltip.Content className="tip" sideOffset={6}>{text}</RTooltip.Content>
      </RTooltip.Portal>
    </RTooltip.Root>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const tone = {
    draft: 'text-accent', published: 'text-good', archived: 'text-ink-faint',
    active: 'text-brand', completed: 'text-good', abandoned: 'text-ink-faint',
    interrupted: 'text-bad', closed: 'text-ink-faint',
  }[status] ?? 'text-ink-faint';
  return <span className={cx('tag', tone)}>{status}</span>;
}

export function IssueList({ issues, testId }: { issues: ValidationIssue[]; testId?: string }) {
  if (!issues.length) return <p className="text-sm font-semibold text-good" data-testid={testId ? `${testId}-ok` : undefined}>Ready to publish</p>;
  return (
    <ul className="space-y-1 text-sm" data-testid={testId}>
      {issues.map((i, n) => (
        <li key={n} className={cx('flex items-start gap-2 font-medium', i.severity === 'error' ? 'text-bad' : 'text-brand')}>
          {i.severity === 'error'
            ? <XCircle size={16} weight="fill" className="mt-0.5 shrink-0" aria-hidden="true" />
            : <Warning size={16} weight="fill" className="mt-0.5 shrink-0" aria-hidden="true" />}
          <span>{i.message}</span>
        </li>
      ))}
    </ul>
  );
}

/** An empty state is an invitation to act, so it always offers the next step. */
export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-3 py-8">
      <p className="h-section text-[1.05rem] text-ink">{title}</p>
      {children && <p className="max-w-[60ch] text-sm text-ink-dim">{children}</p>}
      {action}
    </div>
  );
}

// ------------------------------------------------------------------ confirmation dialog
export function useConfirm() {
  const [state, setState] = useState<{ title: string; body: string; confirmLabel: string; danger: boolean; typed?: string; resolve(v: boolean): void } | null>(null);
  const [typed, setTyped] = useState('');
  const confirm = (title: string, body: string, opts: { confirmLabel?: string; danger?: boolean; requireTyping?: string } = {}) =>
    new Promise<boolean>((resolve) => {
      setTyped('');
      setState({ title, body, confirmLabel: opts.confirmLabel ?? 'Confirm', danger: opts.danger ?? true, typed: opts.requireTyping, resolve });
    });

  const close = (value: boolean) => { state?.resolve(value); setState(null); };
  const dialog = (
    <RDialog.Root open={!!state} onOpenChange={(open) => { if (!open) close(false); }}>
      <RDialog.Portal>
        <RDialog.Overlay className="overlay" />
        <RDialog.Content className="modal" aria-describedby="confirm-body">
          <div className="p-6">
            <RDialog.Title className="h-section text-xl">{state?.title}</RDialog.Title>
            <RDialog.Description id="confirm-body" className="mt-3 whitespace-pre-line text-sm leading-relaxed text-ink-dim">{state?.body}</RDialog.Description>
            {state?.typed && (
              <Field label={`Type ${state.typed} to confirm`} className="mt-4">
                <TextInput autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} data-testid="confirm-typed" />
              </Field>
            )}
            <div className="mt-6 flex justify-end gap-2">
              <Button variant="secondary" onClick={() => close(false)} data-testid="confirm-cancel">Cancel</Button>
              <Button variant={state?.danger ? 'danger' : 'primary'} disabled={!!state?.typed && typed !== state.typed}
                onClick={() => close(true)} data-testid="confirm-ok">{state?.confirmLabel}</Button>
            </div>
          </div>
        </RDialog.Content>
      </RDialog.Portal>
    </RDialog.Root>
  );
  return { confirm, dialog };
}

/** A modal that hosts a form, for flows too involved for a confirm. */
export function Modal({ open, onOpenChange, title, description, children }: {
  open: boolean; onOpenChange(v: boolean): void; title: string; description?: string; children: ReactNode;
}) {
  return (
    <RDialog.Root open={open} onOpenChange={onOpenChange}>
      <RDialog.Portal>
        <RDialog.Overlay className="overlay" />
        <RDialog.Content className="modal">
          <div className="p-6">
            <RDialog.Title className="h-section text-xl">{title}</RDialog.Title>
            {description
              ? <RDialog.Description className="mt-2 text-sm leading-relaxed text-ink-dim">{description}</RDialog.Description>
              : <RDialog.Description className="sr-only">{title}</RDialog.Description>}
            <div className="mt-5">{children}</div>
          </div>
        </RDialog.Content>
      </RDialog.Portal>
    </RDialog.Root>
  );
}

export function fmtDate(iso: string | null | undefined) {
  if (!iso) return '—';
  const d = new Date(iso);
  return `${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}
