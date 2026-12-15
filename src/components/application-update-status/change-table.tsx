'use client';

/**
 * Field | Previous value | New value: one activity's changes, the previous value in red and the new
 * one in green. Kept apart from the rest of the module's UI so a record dialog anywhere in the app
 * (`RecordHistory`) can show it without loading the module.
 */

import { formatAuditValueText, humanizeField } from '@/lib/audit/audit-format';
import { MASKED, REDACTED } from '@/lib/audit/audit-redact';
import type { FieldChange } from '@/lib/audit/audit-types';
import { cn } from '@/lib/utils';

function ChangeValue({ value, tone }: { value: unknown; tone: 'from' | 'to' }) {
  const text = formatAuditValueText(value);
  const hidden = value === MASKED || value === REDACTED;
  return (
    <span
      className={cn(
        'block whitespace-pre-wrap break-words',
        hidden ? 'text-muted-foreground' : tone === 'from' ? 'text-red-700' : 'font-medium text-emerald-700',
      )}
    >
      {text}
    </span>
  );
}

/** Field | Previous value | New value — previous in red, new in green. */
export function ChangeTable({ changes, masked }: { changes: Record<string, FieldChange>; masked?: boolean }) {
  const entries = Object.entries(changes);
  if (!entries.length) return <p className="text-sm text-muted-foreground">No field-level changes were recorded for this activity.</p>;
  return (
    <div className="min-w-0 overflow-x-auto rounded-lg border">
      <table className="w-full table-fixed text-sm">
        <colgroup>
          <col className="w-[30%]" />
          <col className="w-[35%]" />
          <col className="w-[35%]" />
        </colgroup>
        <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
          <tr>
            <th scope="col" className="px-2 py-2 font-semibold sm:px-3">
              Field
            </th>
            <th scope="col" className="px-2 py-2 font-semibold sm:px-3">
              Previous value
            </th>
            <th scope="col" className="px-2 py-2 font-semibold sm:px-3">
              New value
            </th>
          </tr>
        </thead>
        <tbody>
          {entries.map(([field, change]) => (
            <tr key={field} className="border-t align-top">
              <th scope="row" className="break-words px-2 py-2 text-left font-medium text-foreground sm:px-3" title={field}>
                {humanizeField(field)}
              </th>
              <td className="bg-red-50/40 px-2 py-2 sm:px-3">
                <ChangeValue value={change.from} tone="from" />
              </td>
              <td className="bg-emerald-50/40 px-2 py-2 sm:px-3">
                <ChangeValue value={change.to} tone="to" />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {masked ? (
        <p className="border-t px-3 py-1.5 text-[11px] text-muted-foreground">
          Personal fields show as dots without Change Details › View Sensitive.
        </p>
      ) : null}
    </div>
  );
}

