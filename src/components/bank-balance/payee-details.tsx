'use client';

/**
 * Who a payment is for, beside the name: the account to pay into, as text; and, on a payment with
 * no requisition behind it, the department, project and account to pick or type. A row from a
 * requisition takes all of these from the requisition and offers none of them for editing.
 */

import { Landmark } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { bankAndBranch } from '@/lib/bank-voucher';
import { bankErrors, hasBank, type ExpenseBankDetails, type ExpenseBankField } from '@/lib/expenses-bank';
import { cn } from '@/lib/utils';

/** An account to pay into: holder, number, IFSC, then the bank. `none` is shown when there is no account. */
export function PayToText({ bank, none = 'Not recorded', className }: { bank: Partial<ExpenseBankDetails> | undefined; none?: string; className?: string }) {
  if (!hasBank(bank)) return <span className={cn('text-muted-foreground', className)}>{none}</span>;
  const place = bankAndBranch(bank);
  return (
    <span className={cn('block min-w-0 break-words leading-snug', className)}>
      {bank?.accountHolderName && <span className="block font-semibold text-foreground">{bank.accountHolderName}</span>}
      <span className="block font-mono text-foreground">
        {bank?.accountNumber || 'No account number'}
        {bank?.ifscCode ? <span className="whitespace-nowrap"> · {bank.ifscCode}</span> : null}
      </span>
      {place && <span className="block text-muted-foreground">{place}</span>}
    </span>
  );
}

const NONE = '__none__';

function PickOne({
  label,
  value,
  options,
  required,
  invalid,
  onChange,
}: {
  label: string;
  value: string;
  options: ReadonlyArray<readonly [string, string]>;
  required: boolean;
  invalid: boolean;
  onChange: (id: string) => void;
}) {
  return (
    <Select value={value || NONE} onValueChange={(next) => onChange(next === NONE ? '' : next)}>
      <SelectTrigger aria-label={label} className={cn('h-8 min-w-0 rounded-lg text-left text-[12.5px] [&>span]:truncate', !value && 'text-muted-foreground', invalid && 'border-destructive')}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE}>{`${label}${required ? ' *' : ''}`}</SelectItem>
        {options.map(([id, name]) => (
          <SelectItem key={id} value={id}>{name}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

const ACCOUNT_INPUTS: Array<{ field: ExpenseBankField; label: string; mono?: boolean }> = [
  { field: 'accountHolderName', label: 'Name on the account' },
  { field: 'accountNumber', label: 'Account number', mono: true },
  { field: 'ifscCode', label: 'IFSC code', mono: true },
  { field: 'bankName', label: 'Bank' },
];

export interface DirectPayee {
  departmentId?: string;
  projectId?: string;
  payTo: ExpenseBankDetails;
  payToOpen?: boolean;
}

/** One field as Field Control has it. */
interface FieldShown {
  visible: boolean;
  required: boolean;
  label: string;
}

/** The extra fields of a payment without a requisition, each as Field Control shows it. */
export function DirectPayeeFields({
  row,
  value,
  onChange,
  departments,
  projects,
  fields,
  showErrors,
}: {
  /** 1-based, for the labels a screen reader hears. */
  row: number;
  value: DirectPayee;
  onChange: (patch: Partial<DirectPayee>) => void;
  departments: ReadonlyArray<readonly [string, string]>;
  projects: ReadonlyArray<readonly [string, string]>;
  fields: { department: FieldShown; project: FieldShown; payTo: FieldShown };
  showErrors: boolean;
}) {
  const errors = bankErrors(value.payTo);
  const entered = hasBank(value.payTo);
  const open = value.payToOpen || entered || fields.payTo.required;
  return (
    <div className="mt-1.5 min-w-0 space-y-1.5">
      {(fields.department.visible || fields.project.visible) && (
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          {fields.department.visible && (
            <PickOne
              label={fields.department.label}
              value={value.departmentId ?? ''}
              options={departments}
              required={fields.department.required}
              invalid={showErrors && fields.department.required && !value.departmentId}
              onChange={(departmentId) => onChange({ departmentId })}
            />
          )}
          {fields.project.visible && (
            <PickOne
              label={fields.project.label}
              value={value.projectId ?? ''}
              options={projects}
              required={fields.project.required}
              invalid={showErrors && fields.project.required && !value.projectId}
              onChange={(projectId) => onChange({ projectId })}
            />
          )}
        </div>
      )}
      {fields.payTo.visible &&
        (open ? (
          <div className="rounded-lg border bg-muted/30 p-2">
            <span className="mb-1 block text-[10.5px] font-bold uppercase tracking-[0.06em] text-muted-foreground">
              {fields.payTo.label}
              {fields.payTo.required && <span className="text-destructive"> *</span>}
            </span>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {ACCOUNT_INPUTS.map(({ field, label, mono }) => (
                <Input
                  key={field}
                  aria-label={`Row ${row} ${label.toLowerCase()}`}
                  placeholder={label}
                  value={value.payTo[field]}
                  className={cn(
                    'h-8 rounded-lg text-[12.5px]',
                    mono && 'font-mono',
                    showErrors && (errors[field] || (fields.payTo.required && !entered && field !== 'bankName')) && 'border-destructive',
                  )}
                  onChange={(event) => onChange({ payTo: { ...value.payTo, [field]: event.target.value } })}
                />
              ))}
            </div>
            {showErrors && Object.values(errors)[0] && <p className="mt-1 text-[11px] text-destructive">{Object.values(errors)[0]}</p>}
          </div>
        ) : (
          <button type="button" className="inline-flex items-center gap-1 text-[12px] font-bold text-violet-700 hover:underline dark:text-violet-400" onClick={() => onChange({ payToOpen: true })}>
            <Landmark aria-hidden className="h-3.5 w-3.5" />
            Add the account to pay into
          </button>
        ))}
    </div>
  );
}
