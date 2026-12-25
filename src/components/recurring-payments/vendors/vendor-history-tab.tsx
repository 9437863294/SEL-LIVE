'use client';

/** What was changed on a vendor and by whom; changes to its bank details first, with both values. */

import { useEffect, useState } from 'react';
import { collection, onSnapshot, orderBy, query } from 'firebase/firestore';
import { History, Landmark } from 'lucide-react';
import { TableCard } from '@/components/shared/table-card';
import { Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableLoading, TableRow } from '@/components/ui/table';
import { db } from '@/lib/firebase';
import { RP_COLLECTIONS, maskAccount } from '@/lib/recurring-payments';
import { ReportErrorBanner } from '../report-ui';
import type { BankSnapshot } from './vendor-data';

interface VendorAudit {
  id: string;
  action: string;
  summary?: string;
  userName?: string;
  bankChanged?: boolean;
  previousValue?: Partial<BankSnapshot> | null;
  newValue?: Partial<BankSnapshot> | null;
  createdAt?: { toDate?: () => Date } | null;
}

const when = (entry: VendorAudit) => entry.createdAt?.toDate?.().toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) ?? '—';
const BANK_FIELDS = [
  { key: 'bankName', label: 'Bank', read: (value?: Partial<BankSnapshot> | null) => value?.bankName || 'Blank' },
  { key: 'maskedAccountNumber', label: 'Account', read: (value?: Partial<BankSnapshot> | null) => maskAccount(value?.maskedAccountNumber) || 'Blank' },
  { key: 'ifsc', label: 'IFSC', read: (value?: Partial<BankSnapshot> | null) => value?.ifsc || 'Blank' },
] as const;

/** One row per bank detail that changed. Two accounts can share the four digits kept, which is said rather than hidden. */
function bankChanges(entry: VendorAudit) {
  const changed = BANK_FIELDS.filter((field) => field.read(entry.previousValue) !== field.read(entry.newValue));
  return changed.length
    ? changed.map((field) => ({ id: `${entry.id}-${field.key}`, entry, detail: field.label, before: field.read(entry.previousValue), after: field.read(entry.newValue) }))
    : [{ id: entry.id, entry, detail: 'Account', before: BANK_FIELDS[1].read(entry.previousValue), after: `${BANK_FIELDS[1].read(entry.newValue)} (another number, same last four digits)` }];
}

export function VendorHistoryTab({ vendorId }: { vendorId: string }) {
  const [result, setResult] = useState<{ vendorId: string; rows: VendorAudit[]; error: boolean } | null>(null);
  useEffect(
    () =>
      onSnapshot(
        query(collection(db, RP_COLLECTIONS.vendors, vendorId, RP_COLLECTIONS.auditLogs), orderBy('createdAt', 'desc')),
        (snapshot) => setResult({ vendorId, rows: snapshot.docs.map((item) => ({ id: item.id, ...item.data() }) as VendorAudit), error: false }),
        () => setResult({ vendorId, rows: [], error: true }),
      ),
    [vendorId],
  );
  const current = result?.vendorId === vendorId ? result : null;
  const rows = current?.rows ?? [];
  const bank = rows.filter((entry) => entry.bankChanged).flatMap(bankChanges);
  if (current?.error) return <ReportErrorBanner message="This vendor's history could not be loaded. Check your connection, or that you still have access, and reload the page." />;
  return (
    <div className="space-y-4">
      <TableCard title="Bank detail changes" icon={Landmark} description="Admin and Accounts are told about each of these. Only the last four digits of an account number are kept." descriptionAs="info" scroll="natural">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>When</TableHead>
              <TableHead>Detail</TableHead>
              <TableHead>Before</TableHead>
              <TableHead>After</TableHead>
              <TableHead>Changed by</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {!current && <TableLoading colSpan={5} rows={2} />}
            {bank.map((change) => (
              <TableRow key={change.id}>
                <TableCell className="whitespace-nowrap">{when(change.entry)}</TableCell>
                <TableCell>{change.detail}</TableCell>
                <TableCell>{change.before}</TableCell>
                <TableCell className="font-medium">{change.after}</TableCell>
                <TableCell className="whitespace-nowrap">{change.entry.userName || '—'}</TableCell>
              </TableRow>
            ))}
            {current && !bank.length && <TableEmpty colSpan={5}>The bank details have not been changed since this vendor was added.</TableEmpty>}
          </TableBody>
        </Table>
      </TableCard>
      <TableCard title="All changes" icon={History} count={rows.length} noun="change" scroll="natural">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>When</TableHead>
              <TableHead>Change</TableHead>
              <TableHead>Details</TableHead>
              <TableHead>Changed by</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {!current && <TableLoading colSpan={4} rows={3} />}
            {rows.map((entry) => (
              <TableRow key={entry.id}>
                <TableCell className="whitespace-nowrap">{when(entry)}</TableCell>
                <TableCell className="whitespace-nowrap font-medium">{entry.action}</TableCell>
                <TableCell>{entry.summary || '—'}</TableCell>
                <TableCell className="whitespace-nowrap">{entry.userName || '—'}</TableCell>
              </TableRow>
            ))}
            {current && !rows.length && <TableEmpty colSpan={4}>No changes recorded.</TableEmpty>}
          </TableBody>
        </Table>
      </TableCard>
    </div>
  );
}
