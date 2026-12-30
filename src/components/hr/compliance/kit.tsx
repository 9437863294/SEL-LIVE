'use client';

/** The small parts Labour Compliance's screens share, in the HR module's own look. */

import { createContext, useCallback, useContext, useId, useRef, useState, type ReactNode } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import type { ZodTypeAny } from 'zod';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { InfoTip } from '@/components/shared/info-tip';
import { StatusBadge } from '@/components/shared/status-badge';
import { useToast } from '@/hooks/use-toast';
import type { StatusTone } from '@/lib/status-tone';
import { cn } from '@/lib/utils';
import { DAY_CODE_LABEL, MARK_LABEL, type DayCode } from '@/lib/compliance/attendance';
import { addMonths, dmy, monthLabel } from '@/lib/compliance/dates';
import { PACK_STATUS_LABEL, type PackStatus } from '@/lib/compliance/types';
import type { DueState } from '@/lib/compliance/server/packs';
import { HR_DIALOG_FIELD, HR_DIALOG_PRIMARY } from '../hr-dialog-kit';
import { HrEmptyState } from '../hr-ui';
import { ComplianceApiError, errorText } from './api';

/** This month in India, whatever the clock's timezone. */
export const thisMonth = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()).slice(0, 7);

export const COMPLIANCE_EYEBROW = 'PEOPLE & CULTURE · COMPLIANCE';
/** The banner stays light in dark mode, but its white buttons inherit the page's text colour. */
export const BANNER_INK = 'dark:text-[#252943]';

/** For a long dialog: keeps its pickers' hidden inputs inside the scrolling body, or the dialog itself scrolls and loses its heading. */
export const BODY = 'relative';

/** A month from a list: a month box has no picker in Firefox or Safari, and moves the page on at every key typed. */
export function MonthPicker({ value, onChange }: { value: string; onChange: (month: string) => void }) {
  const months = Array.from({ length: 24 }, (_, back) => addMonths(thisMonth(), -back));
  if (!months.includes(value)) months.push(value);
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label="Wage month" className="w-full bg-white text-left sm:w-[11rem] [&>span]:truncate"><SelectValue /></SelectTrigger>
      <SelectContent>{months.map((month) => <SelectItem key={month} value={month}>{monthLabel(month)}</SelectItem>)}</SelectContent>
    </Select>
  );
}

/** Radix has no empty choice, so "none" travels under a name of its own. */
const NONE = '__none__';

/* ── fields ── */

/** Fields look like the HR dialogs'; on a page they take the page's own look, so they follow the theme. */
const FieldLook = createContext(HR_DIALOG_FIELD);
export const PageFields = ({ children }: { children: ReactNode }) => <FieldLook.Provider value="">{children}</FieldLook.Provider>;

export function Field({ label, tip, error, errorId, required = false, className, children }: { label: string; tip?: ReactNode; error?: string; /** What the control names as its description. */ errorId?: string; required?: boolean; className?: string; children: ReactNode }) {
  return (
    <div className={cn('min-w-0', className)}>
      <div className="flex min-w-0 items-center gap-1">
        <Label className="text-xs">
          {label}
          {required && <span className="text-rose-600"> *</span>}
        </Label>
        {tip ? <InfoTip label={`About “${label}”`}>{tip}</InfoTip> : null}
      </div>
      {children}
      {error && <p id={errorId} className="mt-1 text-xs text-rose-700">{error}</p>}
    </div>
  );
}

interface FieldProps { label: string; tip?: ReactNode; error?: string; required?: boolean; className?: string; disabled?: boolean }

export function TextField({ value, onChange, type = 'text', placeholder, multiline = false, max, min, disabled, ...field }: FieldProps & { value: string; onChange: (value: string) => void; type?: 'text' | 'date'; placeholder?: string; multiline?: boolean; max?: string; min?: string }) {
  const errorId = useId();
  const shared = { 'aria-label': field.label, 'aria-invalid': Boolean(field.error), 'aria-describedby': field.error ? errorId : undefined, value, disabled, placeholder, className: useContext(FieldLook) };
  return (
    <Field {...field} errorId={errorId}>
      {multiline ? <Textarea {...shared} rows={2} onChange={(event) => onChange(event.target.value)} /> : <Input {...shared} type={type} max={max} min={min} onChange={(event) => onChange(event.target.value)} />}
    </Field>
  );
}

/** Holds what was typed, so "12." and an emptied box stay as they are while typing. */
export function NumberField({ value, onChange, placeholder, disabled, ...field }: FieldProps & { value: string; onChange: (value: string) => void; placeholder?: string }) {
  const look = useContext(FieldLook);
  const errorId = useId();
  return (
    <Field {...field} errorId={errorId}>
      <Input aria-label={field.label} aria-invalid={Boolean(field.error)} aria-describedby={field.error ? errorId : undefined} inputMode="decimal" value={value} disabled={disabled} placeholder={placeholder} className={cn(look, 'tabular-nums')} onChange={(event) => onChange(event.target.value.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1'))} />
    </Field>
  );
}

export interface Choice { value: string; label: string }
export function ChoiceField({ value, onChange, choices, none, placeholder = 'Choose…', disabled, ...field }: FieldProps & { value: string; onChange: (value: string) => void; choices: readonly Choice[]; /** Offers an empty choice under this name. */ none?: string; placeholder?: string }) {
  const look = useContext(FieldLook);
  const errorId = useId();
  return (
    <Field {...field} errorId={errorId}>
      <Select value={value || (none ? NONE : '')} onValueChange={(next) => onChange(next === NONE ? '' : next)} disabled={disabled}>
        <SelectTrigger aria-label={field.label} aria-invalid={Boolean(field.error)} aria-describedby={field.error ? errorId : undefined} className={cn(look, 'text-left [&>span]:truncate')}>
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {none && <SelectItem value={NONE}>{none}</SelectItem>}
          {choices.map((choice) => <SelectItem key={choice.value} value={choice.value}>{choice.label}</SelectItem>)}
        </SelectContent>
      </Select>
    </Field>
  );
}

export const toNumber = (text: string): number => Number(text) || 0;
/** An empty box means "not typed over". */
export const toTyped = (text: string): number | null => (text.trim() === '' || Number.isNaN(Number(text)) ? null : Number(text));

/** Each field's first message, by its path; empty when the value is ready to send. */
export function problemsOf(schema: ZodTypeAny, value: unknown): Record<string, string> {
  const result = schema.safeParse(value);
  const found: Record<string, string> = {};
  if (!result.success) for (const issue of result.error.issues) found[issue.path.join('.')] ??= issue.message;
  return found;
}

/** The server's message for each field — but not one left over from another form that shares the same `fields`. */
export function useOwnFields(fields: Record<string, string>): Record<string, string> {
  const [before] = useState(fields);
  return fields === before ? {} : fields;
}

/* ── saving ── */

/** What a failure is called, by the first word of the change's name. */
const FAILED: Record<string, string> = {
  refresh: 'Could not fetch from greytHR', another: 'Could not add', generate: 'Could not generate', zip: 'Could not download', file: 'Could not download', upload: 'Could not attach the file', read: 'Could not read the challan',
  remove: 'Could not remove', aadhaar: 'Could not show the Aadhaar number', submit: 'Could not mark submitted', verify: 'Could not mark verified', reopen: 'Could not reopen',
};

/** Runs one change at a time, says how it went, and keeps the server's message for each field. */
export function useAction() {
  const { toast } = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  // The button disables on the next render; a second click can land before that.
  const running = useRef(false);
  const run = useCallback(async <T,>(name: string, work: () => Promise<T>, done?: string | ((result: T) => string | null)): Promise<T | undefined> => {
    if (running.current) return undefined;
    running.current = true;
    setBusy(name);
    setFields({});
    try {
      const result = await work();
      const message = typeof done === 'function' ? done(result) : done;
      if (message) toast({ title: message });
      return result;
    } catch (error) {
      if (error instanceof ComplianceApiError) setFields(error.fields);
      toast({ title: FAILED[name.split('-')[0]] ?? 'Could not save', description: errorText(error), variant: 'destructive' });
      return undefined;
    } finally {
      running.current = false;
      setBusy(null);
    }
  }, [toast]);
  return { busy, run, fields };
}

export function DialogActions({ onCancel, busy, disabled = false, label, icon, between }: { onCancel: () => void; busy: boolean; disabled?: boolean; label: string; icon?: ReactNode; /** Another button, after Cancel. */ between?: ReactNode }) {
  return (
    <>
      <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>Cancel</Button>
      {between}
      <Button type="submit" className={cn('gap-2', HR_DIALOG_PRIMARY)} disabled={busy || disabled}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : icon} {label}
      </Button>
    </>
  );
}

/* ── showing ── */

export const day = (iso: string | null | undefined) => dmy(iso) || '—';
export const dateTime = (iso: string) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
export const count = (value: number, one: string, many = `${one}s`) => `${value} ${value === 1 ? one : many}`;

/** The registers' day codes, in the same colours wherever they are shown. */
export const CODE_LOOK: Record<string, string> = {
  P: 'border-emerald-200 bg-emerald-50 text-emerald-800', A: 'border-rose-200 bg-rose-50 text-rose-800', WO: 'border-slate-200 bg-slate-100 text-slate-600', H: 'border-violet-200 bg-violet-50 text-violet-800', L: 'border-blue-200 bg-blue-50 text-blue-800',
};
export const codeTitle = (code: string) => (!code ? 'not marked' : MARK_LABEL[code as keyof typeof MARK_LABEL] ?? code.split('/').map((half) => DAY_CODE_LABEL[half as DayCode]).join(' and '));

const STATUS_TONE: Record<PackStatus, StatusTone> = { draft: 'neutral', generated: 'info', submitted: 'progress', verified: 'success' };
export const PackStatusBadge = ({ status }: { status: PackStatus }) => <StatusBadge tone={STATUS_TONE[status]}>{PACK_STATUS_LABEL[status]}</StatusBadge>;

export function DueBadge({ state, daysLeft }: { state: DueState; daysLeft: number }) {
  if (state === 'done') return null;
  if (state === 'overdue') return <StatusBadge tone="danger">Overdue by {count(-daysLeft, 'day')}</StatusBadge>;
  if (state === 'soon') return <StatusBadge tone="warning">{daysLeft === 0 ? 'Due today' : `Due in ${count(daysLeft, 'day')}`}</StatusBadge>;
  return null;
}

export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <HrEmptyState
      title="This could not be loaded"
      description={message}
      action={<Button size="sm" variant="outline" className="gap-2" onClick={onRetry}><RefreshCw className="h-4 w-4" /> Try again</Button>}
    />
  );
}
