'use client';

/** What is still wrong with the month, and its checklist. */

import { useRef, useState } from 'react';
import { ArrowRight, CheckCircle2, Download, FileText, Loader2, Paperclip, ScanText, Sparkles, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import type { PackTab, Problem } from '@/lib/compliance/checks';
import { isLocked, type FileRef } from '@/lib/compliance/types';
import { HrDataList, HrEmptyState, HrSection, type HrListColumn } from '../hr-ui';
import { apiSend, downloadFile, uploadPackFile, type PackView } from './api';
import { dateTime } from './kit';
import type { PackProps } from './pack';
import { ChallanDialog, type ReadChallan } from './pack-remittance';

const GO_LABEL: Record<PackTab, string> = { overview: 'Checklist', people: 'People', attendance: 'Attendance', incidents: 'Incidents', remittance: 'Remittance', setup: 'Purchase order', settings: 'Settings' };
type Item = PackView['pack']['items'][number] & { id: string };

export function PackOverview(props: PackProps) {
  const { view, boot, canEdit, busy, act, run, reload, go } = props;
  const picker = useRef<HTMLInputElement>(null);
  const [target, setTarget] = useState<Item | null>(null);
  const [removing, setRemoving] = useState<FileRef | null>(null);
  const [challan, setChallan] = useState<ReadChallan | null>(null);
  const items: Item[] = view.pack.items.map((item) => ({ ...item, id: item.key }));
  const canGenerate = boot.rights.generate && !isLocked(view.pack.status);
  const working = busy !== null;
  const spin = (name: string, icon: React.ReactNode) => (busy === name ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : icon);

  const upload = async (file: File | undefined) => {
    if (!file || !target) return;
    const saved = await run(`upload-${target.key}`, () => uploadPackFile(view.pack.id, target.key, file), 'File attached');
    if (!saved) return;
    await reload();
    if (target.challan && boot.canReadChallans && /pdf$|^image\//.test(saved.contentType)) await read(target, saved);
  };
  const read = async (item: Item, file: FileRef) => {
    const answer = await run(`read-${item.key}`, () => apiSend<{ result: ReadChallan }>('POST', `packs/${view.pack.id}`, { action: 'read-challan', itemKey: item.key, fileId: file.id }));
    if (answer) setChallan(answer.result);
  };

  const columns: Array<HrListColumn<Item>> = [
    { header: 'Document', mobile: 'title', cell: (row) => <span className="font-medium text-slate-800">{row.title}</span> },
    { header: 'Needed', cell: (row) => (row.required ? 'Required' : 'Optional') },
    { header: 'Status', mobile: 'aside', cell: (row) => <ItemStatus item={row} /> },
    { header: 'File', cell: (row) => (row.files.length ? <Files item={row} canDownload={boot.rights.download} canRemove={canEdit && row.type === 'upload'} working={working} onDownload={(file) => run(`file-${file.id}`, () => downloadFile(file))} onRemove={setRemoving} /> : '—') },
    { header: 'Last changed', className: 'hidden 2xl:table-cell', cell: (row) => { const last = row.files.at(-1); return last ? <span className="whitespace-nowrap">{dateTime(last.at)}</span> : '—'; } },
    { header: 'By', className: 'hidden 2xl:table-cell', cell: (row) => <span className="whitespace-nowrap">{row.files.at(-1)?.byName ?? '—'}</span> },
    ...(canGenerate || canEdit ? [{
      header: 'Actions', mobile: 'footer', cell: (row) => (
        <div className="flex flex-wrap gap-1.5">
          {row.type === 'generated' && canGenerate && (
            <Button size="sm" variant="outline" className="gap-1.5" disabled={working} onClick={() => act(`generate-${row.key}`, { action: 'generate', items: [row.key] }, 'Register generated')}>{spin(`generate-${row.key}`, <Sparkles className="h-3.5 w-3.5" />)} {row.files.length ? 'Generate again' : 'Generate'}</Button>
          )}
          {row.type === 'upload' && canEdit && (
            <>
              {row.challan && boot.canReadChallans && row.files.length > 0 && <Button size="sm" variant="outline" className="gap-1.5" disabled={working} onClick={() => read(row, row.files.at(-1)!)}>{spin(`read-${row.key}`, <ScanText className="h-3.5 w-3.5" />)} Read details</Button>}
              <Button size="sm" variant="outline" className="gap-1.5" disabled={working} onClick={() => { setTarget(row); picker.current?.click(); }}>{spin(`upload-${row.key}`, <Paperclip className="h-3.5 w-3.5" />)} Attach</Button>
            </>
          )}
        </div>
      ),
    } satisfies HrListColumn<Item>] : []),
  ];

  return (
    <div className="space-y-4">
      <input ref={picker} type="file" className="hidden" accept=".pdf,.jpg,.jpeg,.png,.xlsx,.xls,.csv,.txt,.zip" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; void upload(file); }} />
      {!isLocked(view.pack.status) && <Problems problems={view.problems} go={go} canSetUp={boot.rights.setup} />}
      <TableCard title="Checklist" count={items.length}>
        <div className="p-3 sm:p-0"><HrDataList frameless rows={items} columns={columns} empty={<HrEmptyState title="The checklist is empty" description="Switch items on in this purchase order's setup." />} /></div>
      </TableCard>
      <ConfirmDialog
        open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)} destructive loading={working} title="Remove this file?" description={removing?.name} confirmLabel="Remove"
        onConfirm={async () => { if (await run('remove', () => apiSend('DELETE', `files/${removing!.id}`), 'File removed')) await reload(); }}
      />
      {challan && <ChallanDialog {...props} head={challan.head} reading={challan.reading} onClose={() => setChallan(null)} />}
    </div>
  );
}

function ItemStatus({ item }: { item: Item }) {
  if (item.outdated) return <StatusBadge tone="warning">Out of date</StatusBadge>;
  if (item.files.length) return <StatusBadge tone="success">{item.type === 'generated' ? 'Generated' : 'Attached'}</StatusBadge>;
  return <StatusBadge tone={item.required ? 'danger' : 'neutral'}>{item.type === 'generated' ? 'Not generated' : 'Not attached'}</StatusBadge>;
}

function Files({ item, canDownload, canRemove, working, onDownload, onRemove }: { item: Item; canDownload: boolean; canRemove: boolean; working: boolean; onDownload: (file: FileRef) => void; onRemove: (file: FileRef) => void }) {
  return (
    <ul className="min-w-0 space-y-1">
      {item.files.map((file) => (
        <li key={file.id} className="flex min-w-0 items-center gap-1.5">
          <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          {/* Every register's name starts with the same PO and month, so its own part is what is shown. */}
          <span className="min-w-0 max-w-[16rem] truncate" title={file.name}>{item.type === 'generated' ? file.name.split(' - ').slice(1).join(' - ') || file.name : file.name}</span>
          {canDownload && <Button size="icon" variant="ghost" className="h-7 w-7 shrink-0" aria-label={`Download ${file.name}`} disabled={working} onClick={() => onDownload(file)}><Download className="h-3.5 w-3.5" /></Button>}
          {canRemove && <Button size="icon" variant="ghost" className="h-7 w-7 shrink-0 text-rose-700" aria-label={`Remove ${file.name}`} disabled={working} onClick={() => onRemove(file)}><Trash2 className="h-3.5 w-3.5" /></Button>}
        </li>
      ))}
    </ul>
  );
}

function Problems({ problems, go, canSetUp }: { problems: Problem[]; go: (tab: PackTab) => void; canSetUp: boolean }) {
  return (
    <HrSection title="Before you submit">
      {!problems.length ? (
        <p className="flex items-center gap-2 text-sm text-emerald-700"><CheckCircle2 className="h-4 w-4" /> Nothing left to put right.</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {problems.map((problem) => (
            <li key={problem.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 first:pt-0 last:pb-0">
              <StatusBadge tone={problem.level === 'bad' ? 'danger' : 'warning'} className="shrink-0">{problem.level === 'bad' ? 'Fix' : 'Check'}</StatusBadge>
              <div className="min-w-0 flex-1 basis-[16rem]">
                <p className="text-sm text-slate-800">{problem.text}</p>
                {problem.names.length > 0 && <p className="truncate text-xs text-muted-foreground" title={problem.names.join(', ')}>{problem.names.join(', ')}</p>}
              </div>
              {problem.go !== 'overview' && (canSetUp || (problem.go !== 'setup' && problem.go !== 'settings')) && <Button size="sm" variant="ghost" className="gap-1.5" onClick={() => go(problem.go)}>{GO_LABEL[problem.go]} <ArrowRight className="h-3.5 w-3.5" /></Button>}
            </li>
          ))}
        </ul>
      )}
    </HrSection>
  );
}
