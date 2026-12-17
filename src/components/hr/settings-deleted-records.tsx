'use client';

import { useMemo, useRef, useState } from 'react';
import { Loader2, RotateCcw, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { HR_DELETABLE, HR_DELETABLE_KINDS, hrRecordRef, type HrDeletableKind } from '@/lib/hr-delete';
import { HrControlError, restoreHrRecord, type HrActor } from '@/lib/hr-requirement-service';
import { HrSection } from './hr-ui';
import { useHrCollection, useHrPermissions } from './use-hr-config';

/**
 * HR Settings › Deleted records: every HR record that was deleted, who deleted it, when and why —
 * and Restore, for holders of that screen's Delete permission. Nothing in the module is ever removed
 * outright, so a mistaken delete is one tap from undone.
 */

interface DeletedRow {
  kind: HrDeletableKind;
  id: string;
  ref: string;
  deletedByName: string;
  deletedAt: Date | null;
  reason: string;
}

type Raw = Record<string, unknown> & {
  id: string;
  isDeleted?: boolean;
  deletedByName?: string;
  deleteReason?: string;
  deletedAt?: { toDate?: () => Date } | null;
};

/** One collection's deleted records. A hook per kind, always called, so the order never changes. */
function useDeleted(kind: HrDeletableKind): { rows: DeletedRow[]; loading: boolean } {
  const { rows, loading } = useHrCollection<Raw>(HR_DELETABLE[kind].collection, true, { includeDeleted: true });
  return useMemo(
    () => ({
      loading,
      rows: rows
        .filter(row => row.isDeleted === true)
        .map(row => ({
          kind,
          id: row.id,
          ref: hrRecordRef(kind, row),
          deletedByName: row.deletedByName || '—',
          deletedAt: row.deletedAt?.toDate?.() ?? null,
          reason: row.deleteReason || '',
        })),
    }),
    [rows, loading, kind],
  );
}

export function HrDeletedRecords({ actor }: { actor: HrActor | null }) {
  const { toast } = useToast();
  const permissions = useHrPermissions();
  const [kindFilter, setKindFilter] = useState<'all' | HrDeletableKind>('all');
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const busyRef = useRef(false);

  const requirement = useDeleted('requirement');
  const manpowerPlan = useDeleted('manpowerPlan');
  const candidate = useDeleted('candidate');
  const application = useDeleted('application');
  const talentPool = useDeleted('talentPool');
  const interview = useDeleted('interview');
  const selection = useDeleted('selection');
  const offer = useDeleted('offer');
  const joining = useDeleted('joining');
  const referral = useDeleted('referral');
  const agency = useDeleted('agency');
  const cost = useDeleted('cost');
  const groups = [requirement, manpowerPlan, candidate, application, talentPool, interview, selection, offer, joining, referral, agency, cost];
  const loading = groups.some(group => group.loading);

  const all = groups
    .flatMap(group => group.rows)
    .sort((a, b) => (b.deletedAt?.getTime() || 0) - (a.deletedAt?.getTime() || 0));
  const term = search.trim().toLowerCase();
  const shown = all
    .filter(row => kindFilter === 'all' || row.kind === kindFilter)
    .filter(row => !term || `${row.ref} ${row.deletedByName} ${row.reason}`.toLowerCase().includes(term));

  const mayRestore = (kind: HrDeletableKind) => HR_DELETABLE[kind].actions.some(action => permissions.can(action, HR_DELETABLE[kind].page));

  const restore = async (row: DeletedRow) => {
    if (!actor || busyRef.current) return;
    busyRef.current = true;
    setBusyId(row.id);
    try {
      await restoreHrRecord(row.kind, row.id, actor);
      toast({ title: `${HR_DELETABLE[row.kind].label} restored`, description: row.ref });
    } catch (error) {
      toast({
        title: 'Not restored',
        description: error instanceof HrControlError || error instanceof Error ? error.message : 'Something went wrong.',
        variant: 'destructive',
      });
    } finally {
      busyRef.current = false;
      setBusyId(null);
    }
  };

  return (
    <HrSection
      title="Deleted records"
      tip="Deleted HR records are hidden everywhere but never removed. Restore one to bring it back; a record whose parent is also deleted (an interview whose pipeline entry is gone, say) needs the parent restored first."
    >
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search" className="h-9 pl-8" aria-label="Search deleted records" />
        </div>
        <Select value={kindFilter} onValueChange={value => setKindFilter(value as typeof kindFilter)}>
          <SelectTrigger className="h-9 w-auto min-w-[11rem]" aria-label="Kind of record"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Everything ({all.length})</SelectItem>
            {HR_DELETABLE_KINDS.map(kind => (
              <SelectItem key={kind} value={kind}>
                {HR_DELETABLE[kind].label} ({all.filter(row => row.kind === kind).length})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </div>
      ) : shown.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-200 p-6 text-center text-sm text-muted-foreground">
          {all.length ? 'Nothing matches.' : 'Nothing has been deleted.'}
        </p>
      ) : (
        <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
          {shown.map(row => (
            <div key={`${row.kind}-${row.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="text-sm font-medium text-slate-800">{row.ref}</span>
                  <span className="text-xs text-muted-foreground">{HR_DELETABLE[row.kind].label}</span>
                </div>
                <div className="text-xs text-muted-foreground">
                  Deleted by {row.deletedByName}
                  {row.deletedAt
                    ? ` on ${row.deletedAt.toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}`
                    : ''}
                  {row.reason ? ` · ${row.reason}` : ''}
                </div>
              </div>
              {mayRestore(row.kind) && (
                <Button size="sm" variant="outline" className="gap-1.5" disabled={busyId === row.id} onClick={() => void restore(row)}>
                  {busyId === row.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />} Restore
                </Button>
              )}
            </div>
          ))}
        </div>
      )}
    </HrSection>
  );
}
