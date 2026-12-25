'use client';

import dynamic from 'next/dynamic';
import { useState, useEffect, useMemo, useCallback } from 'react';
import { Upload, Files, ShieldAlert } from 'lucide-react';

import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { useToast } from '@/hooks/use-toast';
import { db } from '@/lib/firebase';
import { collection, getDocs, orderBy, query, doc, updateDoc, Timestamp } from 'firebase/firestore';
import type { DailyRequisitionEntry, Department, Project, User } from '@/lib/types';
import { withDesignations } from '@/lib/people-directory-client';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useIsMobile } from '@/hooks/use-mobile';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  cardActions,
  OpenRequisitionButton,
  PINNED_CELL,
  PINNED_HEAD,
  QUEUE_ROW,
  QUEUE_TABLE,
  QueueTextCell,
  RowActions,
  type QueueAction,
} from '@/components/daily-requisition/queue-list';
import { RequisitionDocumentDialog } from '@/components/daily-requisition/RequisitionDocumentDialog';
import { format } from 'date-fns';
import { useAuth } from '@/components/auth/AuthProvider';
import {
  dailyPageContainerClass,
  dailyQueueStatClass,
  dailyQueueTabClass,
  dailyQueueTabListClass,
  dailySurfaceCardClass,
} from '@/components/daily-requisition/module-shell';
import { formatINRCompact } from '@/lib/bill-tracking/money';
import { DataList, type ListColumn } from '@/components/shared/data-list';
import { PageHeader } from '@/components/shared/page-header';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import { BtToolbar, ToolbarSearch, ToolbarSelect } from '@/components/bill-tracking/bt-toolbar';
import { documentStatusOf } from '@/lib/daily-requisition-dashboard';
import { DR_DATE_PRESETS, resolveDatePreset, type DRDatePreset } from '@/lib/daily-requisition-settings';
import { useActivityLogger } from '@/hooks/useActivityLogger';
import { ACTIVITY_MODULES } from '@/lib/activity-modules';

// Loaded when a requisition is first opened: most visits only work the documents.
const ViewDailyRequisitionDialog = dynamic(() => import('@/components/daily-requisition/ViewDailyRequisitionDialog'), {
  ssr: false,
});

type DocumentsTab = 'pending' | 'uploaded' | 'missing';

const DAY_MS = 24 * 60 * 60 * 1000;
const formatCurrency = (amount: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(amount);

type EnrichedDailyRequisitionEntry = DailyRequisitionEntry & {
  id: string;
  projectName: string;
  departmentName: string;
  dateText?: string;
  /** Its date as a local yyyy-MM-dd, for the Period filter; '' without one. */
  dateKey?: string;
  createdAtText?: string;
  documentStatusUpdatedAtText?: string;
  /** When its document status last changed, as a local yyyy-MM-dd; '' if never. */
  documentStatusUpdatedKey?: string;
};

export default function ManageDocumentsPage() {
  const { toast } = useToast();
  const { user } = useAuth();
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const { log } = useActivityLogger(ACTIVITY_MODULES.DAILY_REQUISITION);

  const [requisitions, setRequisitions] = useState<EnrichedDailyRequisitionEntry[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  // The whole-page skeleton is for the first load only; a refresh after an action shows skeleton
  // rows inside the table, so the chosen tab and search stay on screen.
  const [hasLoaded, setHasLoaded] = useState(false);
  const [activeTab, setActiveTab] = useState<DocumentsTab>('pending');
  const [searchTerm, setSearchTerm] = useState('');
  const [projectFilter, setProjectFilter] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('');
  const [rangePreset, setRangePreset] = useState<DRDatePreset>('all');
  const [todayKey] = useState(() => format(new Date(), 'yyyy-MM-dd'));
  const [selectedRequisition, setSelectedRequisition] = useState<DailyRequisitionEntry | null>(null);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  /** The requisition whose full details are open. */
  const [viewing, setViewing] = useState<EnrichedDailyRequisitionEntry | null>(null);
  /** The requisition whose document status is being saved. */
  const [savingId, setSavingId] = useState<string | null>(null);
  const isMobile = useIsMobile();

  const canViewPage = can('View', 'Daily Requisition.Manage Documents');
  const canUpload = can('Upload', 'Daily Requisition.Manage Documents');
  const canDownload = can('Download', 'Daily Requisition.Manage Documents');
  const canMarkMissing = can('Mark as Missing', 'Daily Requisition.Manage Documents');
  // Granted under either name, as the Firestore rules accept it.
  const canMarkNotRequired =
    can('Not Required', 'Daily Requisition.Manage Documents') || can('Mark as Not Required', 'Daily Requisition.Manage Documents');
  const canMoveToPending = can('Move to Pending', 'Daily Requisition.Manage Documents');

  // Every state update here follows an await, so calling it from the effect below does not set
  // state synchronously inside the effect. `refreshRequisitions` is the one that shows the spinner.
  const fetchRequisitions = useCallback(async () => {
    try {
      const [qSnap, usersSnap, projectsSnap, departmentsSnap] = await Promise.all([
        getDocs(query(collection(db, 'dailyRequisitions'), orderBy('createdAt', 'desc'))),
        getDocs(collection(db, 'users')),
        getDocs(collection(db, 'projects')),
        getDocs(collection(db, 'departments')),
      ]);
      const projectNames = new Map(projectsSnap.docs.map((d) => [d.id, (d.data() as Project).projectName || '']));
      const departmentNames = new Map(departmentsSnap.docs.map((d) => [d.id, (d.data() as Department).name || '']));

      const entries: EnrichedDailyRequisitionEntry[] = qSnap.docs.map((d) => {
        const data = d.data() as Omit<DailyRequisitionEntry, 'id'> & {
          date?: any;
          createdAt?: any;
          documentStatusUpdatedAt?: any;
        };

        const documentStatus = documentStatusOf(data) as DailyRequisitionEntry['documentStatus'];

        const dateObj: Date | undefined = data.date?.toDate ? data.date.toDate() : undefined;
        const createdAtObj: Date | undefined = data.createdAt?.toDate ? data.createdAt.toDate() : undefined;
        const docUpdatedAtObj: Date | undefined = data.documentStatusUpdatedAt?.toDate
          ? data.documentStatusUpdatedAt.toDate()
          : undefined;

        return {
          ...(data as DailyRequisitionEntry),
          id: d.id,
          projectName: projectNames.get(data.projectId) || '',
          departmentName: departmentNames.get(data.departmentId) || data.departmentId || 'Not recorded',
          documentStatus,
          dateText: dateObj ? format(dateObj, 'dd MMM, yyyy') : data.date ? String(data.date) : '',
          dateKey: dateObj ? format(dateObj, 'yyyy-MM-dd') : '',
          createdAtText: createdAtObj ? format(createdAtObj, 'dd MMM, yyyy HH:mm') : data.createdAt ? String(data.createdAt) : '',
          documentStatusUpdatedAtText: docUpdatedAtObj ? format(docUpdatedAtObj, 'dd MMM, yy HH:mm') : undefined,
          documentStatusUpdatedKey: docUpdatedAtObj ? format(docUpdatedAtObj, 'yyyy-MM-dd') : '',
        };
      });

      setRequisitions(entries);
      setProjects(projectsSnap.docs.map((d) => ({ ...d.data(), id: d.id }) as Project));
      setDepartments(departmentsSnap.docs.map((d) => ({ ...d.data(), id: d.id }) as Department));
      setUsers(await withDesignations(usersSnap.docs.map((doc) => ({ id: doc.id, ...doc.data() } as User))));
    } catch (error) {
      console.error('Error fetching requisitions:', error);
      toast({ title: 'Error', description: 'Failed to load requisition entries.', variant: 'destructive' });
    }
    setIsLoading(false);
    setHasLoaded(true);
  }, [toast]);

  const refreshRequisitions = useCallback(() => {
    setIsLoading(true);
    void fetchRequisitions();
  }, [fetchRequisitions]);

  // Without access the page renders its Access Denied card, whatever `isLoading` says.
  useEffect(() => {
    if (!isAuthLoading && canViewPage) void fetchRequisitions();
  }, [isAuthLoading, canViewPage, fetchRequisitions]);

  /** The projects the requisitions belong to, for the Project filter. */
  const projectOptions = useMemo(
    () =>
      [...new Map(requisitions.filter((req) => req.projectId).map((req) => [req.projectId, req.projectName || req.projectId])).entries()]
        .map(([value, label]) => ({ value, label }))
        .sort((a, b) => a.label.localeCompare(b.label, 'en-IN')),
    [requisitions],
  );

  /** Their departments, for the Department filter. */
  const departmentOptions = useMemo(
    () =>
      [...new Map(requisitions.filter((req) => req.departmentId).map((req) => [req.departmentId, req.departmentName])).entries()]
        .map(([value, label]) => ({ value, label }))
        .sort((a, b) => a.label.localeCompare(b.label, 'en-IN')),
    [requisitions],
  );

  const { pendingUploads, uploadedList, missingList } = useMemo(() => {
    const pending: EnrichedDailyRequisitionEntry[] = [];
    const uploaded: EnrichedDailyRequisitionEntry[] = [];
    const missing: EnrichedDailyRequisitionEntry[] = [];
    const needle = searchTerm.trim().toLowerCase();
    // The period as an inclusive yyyy-MM-dd range on the requisition's date; none for all time.
    const range = resolveDatePreset(rangePreset);
    const from = range ? format(range.from, 'yyyy-MM-dd') : '';
    const to = range ? format(range.to, 'yyyy-MM-dd') : '';

    requisitions.forEach((req) => {
      if (
        needle &&
        !(req.receptionNo || '').toLowerCase().includes(needle) &&
        !(req.depNo || '').toLowerCase().includes(needle) &&
        !req.projectName.toLowerCase().includes(needle) &&
        !req.departmentName.toLowerCase().includes(needle) &&
        !(req.partyName || '').toLowerCase().includes(needle)
      ) {
        return;
      }
      if (projectFilter && req.projectId !== projectFilter) return;
      if (departmentFilter && req.departmentId !== departmentFilter) return;
      if (range && (!req.dateKey || req.dateKey < from || req.dateKey > to)) return;
      switch (req.documentStatus) {
        case 'Uploaded':
          uploaded.push(req);
          break;
        case 'Missing':
        case 'Not Required':
          missing.push(req);
          break;
        case 'Pending':
        default:
          // A cancelled requisition's documents are not waited for (as the dashboard counts them).
          if (req.status !== 'Cancelled') pending.push(req);
          break;
      }
    });
    // The longest waiting first; an undated one last.
    pending.sort((a, b) => (a.dateKey || '9999').localeCompare(b.dateKey || '9999'));
    return { pendingUploads: pending, uploadedList: uploaded, missingList: missing };
  }, [requisitions, searchTerm, projectFilter, departmentFilter, rangePreset]);
  const activeFilterCount = [searchTerm.trim(), projectFilter, departmentFilter, rangePreset !== 'all'].filter(Boolean).length;

  const openDialog = (req: DailyRequisitionEntry) => {
    setSelectedRequisition(req);
    setIsDialogOpen(true);
  };

  const handleUpdateStatus = async (id: string, status: 'Missing' | 'Not Required' | 'Pending') => {
    if (!user) {
      toast({ title: 'Error', description: 'You must be logged in.', variant: 'destructive' });
      return;
    }
    if (savingId) return;
    const before = requisitions.find((r) => r.id === id);
    setSavingId(id);
    try {
      const reqRef = doc(db, 'dailyRequisitions', id);
      await updateDoc(reqRef, {
        documentStatus: status,
        documentStatusUpdatedById: user.id,
        documentStatusUpdatedAt: Timestamp.now(),
      });
      void log(
        'Update Requisition Document Status',
        {
          receptionNo: before?.receptionNo ?? null,
          partyName: before?.partyName ?? null,
          from: before?.documentStatus ?? null,
          to: status,
          attachmentCount: before?.attachments?.length ?? 0,
        },
        { recordId: id, recordRef: before?.receptionNo || undefined },
      );
      toast({ title: 'Status Updated', description: `Entry marked as ${status}.` });
      refreshRequisitions();
    } catch (error) {
      console.error('Error updating status:', error);
      toast({ title: 'Error', description: 'Failed to update status.', variant: 'destructive' });
    } finally {
      setSavingId(null);
    }
  };

  /** What can be done to a requisition's documents from its row: only what the person may do. */
  const actionsFor = (req: EnrichedDailyRequisitionEntry, type: DocumentsTab): QueueAction[] => {
    if (type === 'uploaded') return [{ key: 'manage', label: 'Manage', icon: Files, onSelect: () => openDialog(req) }];
    if (type === 'missing') {
      return canMoveToPending ? [{ key: 'pending', label: 'Move to Pending', onSelect: () => void handleUpdateStatus(req.id, 'Pending') }] : [];
    }
    return [
      ...(canUpload ? [{ key: 'upload', label: 'Upload', icon: Upload, onSelect: () => openDialog(req) }] : []),
      ...(canMarkMissing ? [{ key: 'missing', label: 'Missing', onSelect: () => void handleUpdateStatus(req.id, 'Missing') }] : []),
      ...(canMarkNotRequired ? [{ key: 'not-required', label: 'Not required', onSelect: () => void handleUpdateStatus(req.id, 'Not Required') }] : []),
    ];
  };

  const renderTable = (data: EnrichedDailyRequisitionEntry[], type: DocumentsTab) => {
    const usersMap = new Map(users.map((u) => [u.id, u.name]));
    const columnCount = type === 'pending' ? 6 : type === 'uploaded' ? 8 : 9;
    const updatedBy = (req: EnrichedDailyRequisitionEntry) =>
      (req.documentStatusUpdatedById && usersMap.get(req.documentStatusUpdatedById)) || 'Not recorded';
    const emptyText = activeFilterCount > 0 ? 'Nothing here matches these filters.' : 'No entries found.';

    /** The same row on a phone: a card. */
    const cardColumns: Array<ListColumn<EnrichedDailyRequisitionEntry>> = [
      { header: 'Reception No.', mobile: 'title', cell: (req) => <OpenRequisitionButton receptionNo={req.receptionNo} onOpen={() => setViewing(req)} /> },
      { header: 'Party', mobile: 'title', cell: (req) => req.partyName || '—' },
      { header: 'Net Amount', mobile: 'aside', cell: (req) => <span className="text-sm font-semibold tabular-nums">{formatCurrency(Number(req.netAmount) || 0)}</span> },
      { header: 'Date', cell: (req) => req.dateText || 'Not recorded' },
      { header: 'Department', cell: (req) => req.departmentName },
      { header: 'Project', cell: (req) => req.projectName || '—' },
      ...(type === 'uploaded' ? [{ header: 'Files', cell: (req: EnrichedDailyRequisitionEntry) => req.attachments?.length || 0 }] : []),
      ...(type === 'missing'
        ? [
            { header: 'Status', cell: (req: EnrichedDailyRequisitionEntry) => req.documentStatus || '—' },
            { header: 'Marked by', cell: updatedBy },
          ]
        : []),
      ...(type === 'pending' ? [] : [{ header: 'Updated', cell: (req: EnrichedDailyRequisitionEntry) => req.documentStatusUpdatedAtText ?? 'Not recorded' }]),
      { header: 'Actions', mobile: 'footer', cell: (req) => cardActions(actionsFor(req, type), savingId !== null) },
    ];

    return (
      <>
        {isMobile && !isLoading && (
          <DataList
            rows={data}
            columns={cardColumns}
            cardsOnly
            empty={<p className="rounded-xl border border-dashed bg-card p-8 text-center text-sm text-muted-foreground sm:hidden">{emptyText}</p>}
          />
        )}
        {isMobile && isLoading && <Skeleton className="h-40 w-full rounded-xl sm:hidden" />}
        <TableCard className="hidden sm:block">
          <Table className={QUEUE_TABLE}>
            <TableHeader>
              <TableRow>
                <TableHead>Reception No.</TableHead>
                <TableHead>Party Name</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Department</TableHead>
                <TableHead>Project</TableHead>
                {type === 'uploaded' && <TableHead>Files</TableHead>}
                {type === 'missing' && <TableHead>Status</TableHead>}
                {(type === 'missing' || type === 'uploaded') && <TableHead>Updated</TableHead>}
                {type === 'missing' && <TableHead>Marked by</TableHead>}
                <TableHead className={PINNED_HEAD}>Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <TableRow key={i}>
                    <TableCell colSpan={columnCount}>
                      <Skeleton className="h-6 w-full" />
                    </TableCell>
                  </TableRow>
                ))
              ) : data.length > 0 ? (
                data.map((req) => (
                  // Its number opens the whole requisition; anywhere else on the row, its documents.
                  <TableRow key={req.id} className={`cursor-pointer ${QUEUE_ROW}`} onClick={() => openDialog(req)}>
                    <TableCell className="whitespace-nowrap">
                      <OpenRequisitionButton receptionNo={req.receptionNo} onOpen={() => setViewing(req)} />
                    </TableCell>
                    <QueueTextCell column="party" text={req.partyName} />
                    <TableCell className="whitespace-nowrap">{req.dateText || 'Not recorded'}</TableCell>
                    <QueueTextCell column="department" text={req.departmentName} />
                    <QueueTextCell column="project" text={req.projectName} />
                    {type === 'uploaded' && <TableCell className="tabular-nums">{req.attachments?.length || 0}</TableCell>}
                    {type === 'missing' && (
                      <TableCell className="whitespace-nowrap">
                        {req.documentStatus ? <StatusBadge status={req.documentStatus}>{req.documentStatus}</StatusBadge> : null}
                      </TableCell>
                    )}
                    {(type === 'missing' || type === 'uploaded') && (
                      <TableCell className="whitespace-nowrap">{req.documentStatusUpdatedAtText ?? 'Not recorded'}</TableCell>
                    )}
                    {type === 'missing' && <TableCell className="whitespace-nowrap">{updatedBy(req)}</TableCell>}
                    {/* Upload as a button; Missing and Not required under More. Always in view at the right edge. */}
                    <TableCell className={PINNED_CELL} onClick={(event) => event.stopPropagation()}>
                      <RowActions actions={actionsFor(req, type)} receptionNo={req.receptionNo} disabled={savingId !== null} />
                    </TableCell>
                  </TableRow>
                ))
              ) : (
                <TableRow>
                  <TableCell colSpan={columnCount} className="h-24 text-center">
                    {emptyText}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TableCard>
      </>
    );
  };

  // Header, then the tabs-and-search row, then the register: the page's real layout.
  if (isAuthLoading || (canViewPage && !hasLoaded)) {
    return (
      <div className={`${dailyPageContainerClass} space-y-3`}>
        <Skeleton className="h-44 w-full rounded-xl" />
        <Skeleton className="h-96 w-full rounded-xl" />
      </div>
    );
  }

  if (!canViewPage) {
    return (
      <div className={dailyPageContainerClass}>
        <PageHeader backHref="/daily-requisition" eyebrow="Daily Requisition"
          title="Manage Documents"
          description="Track uploads, document exceptions, and recovery steps."
        />
        <Card className={dailySurfaceCardClass}>
          <CardHeader>
            <CardTitle>Access Denied</CardTitle>
            <CardDescription>You do not have permission to manage documents.</CardDescription>
          </CardHeader>
          <CardContent className="flex justify-center p-8">
            <ShieldAlert className="h-16 w-16 text-destructive" />
          </CardContent>
        </Card>
      </div>
    );
  }

  // The figures beside the tabs read what the tabs show, filters applied.
  const shown = [...pendingUploads, ...uploadedList, ...missingList];
  const updatedToday = shown.filter((req) => req.documentStatusUpdatedKey === todayKey).length;
  const todayMs = new Date(`${todayKey}T00:00`).getTime();
  const oldestPendingDays = pendingUploads.reduce<number | null>((oldest, req) => {
    if (!req.dateKey) return oldest;
    const days = Math.max(0, Math.round((todayMs - new Date(`${req.dateKey}T00:00`).getTime()) / DAY_MS));
    return oldest === null || days > oldest ? days : oldest;
  }, null);
  const filesOnRecord = uploadedList.reduce((sum, req) => sum + (req.attachments?.length || 0), 0);

  const documentTabs = [
    { value: 'pending', label: 'Pending', list: pendingUploads, hint: 'Documents still to upload' },
    { value: 'uploaded', label: 'Uploaded', list: uploadedList, hint: 'Documents on file' },
    { value: 'missing', label: 'Missing / N.R.', list: missingList, hint: 'Marked missing or not required' },
  ] as const;

  return (
    <>
      <div className={dailyPageContainerClass}>
        <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as DocumentsTab)} className="space-y-3">
          {/* One card, as on the workflow stages: the page; its tabs and figures as one row of cells;
              then Bill Tracking's filter toolbar, as on the Bill Register. */}
          <section className="overflow-hidden rounded-xl border bg-card shadow-sm">
            {/* A `space-y-*` parent: globals.css then drops the header's own bottom margin. */}
            <div className="space-y-0 px-4 pb-1 pt-3 sm:px-5 sm:pt-4">
              <PageHeader
                backHref="/daily-requisition"
                breadcrumbs={[{ label: 'Daily Requisition', href: '/daily-requisition' }, { label: 'Manage Documents' }]}
                title="Manage Documents"
              />
            </div>

            <div className="grid grid-cols-1 gap-px border-y bg-border lg:grid-cols-[3fr_2fr]">
              <TabsList
                indicator={false}
                className={dailyQueueTabListClass}
                style={{ gridTemplateColumns: `repeat(${documentTabs.length}, minmax(0, 1fr))` }}
              >
                {documentTabs.map((tab) => {
                  const amount = tab.list.reduce((sum, req) => sum + (Number(req.netAmount) || 0), 0);
                  return (
                    <TabsTrigger key={tab.value} value={tab.value} className={dailyQueueTabClass} title={tab.hint}>
                      <span className="flex max-w-full items-center gap-2">
                        <span className="truncate text-sm font-medium text-muted-foreground group-data-[state=active]/tab:text-primary">{tab.label}</span>
                        <span className="shrink-0 rounded-full bg-muted px-2 text-xs font-semibold leading-5 tabular-nums text-foreground group-data-[state=active]/tab:bg-[image:var(--sel-tab-gradient)] group-data-[state=active]/tab:text-[color:var(--sel-tab-on)]">
                          {tab.list.length.toLocaleString('en-IN')}
                        </span>
                      </span>
                      {/* To the paisa from `sm`; shortened on a phone, where a third of the width can't hold it. */}
                      <span
                        className="max-w-full truncate font-mono text-base font-semibold leading-tight tabular-nums text-muted-foreground group-data-[state=active]/tab:text-foreground"
                        title={formatCurrency(amount)}
                      >
                        <span className="sm:hidden">{formatINRCompact(amount)}</span>
                        <span className="hidden sm:inline">{formatCurrency(amount)}</span>
                      </span>
                    </TabsTrigger>
                  );
                })}
              </TabsList>
              <dl className="grid grid-cols-3 gap-px">
                {[
                  { label: 'Updated today', value: updatedToday.toLocaleString('en-IN') },
                  { label: 'Oldest pending', value: oldestPendingDays === null ? '—' : `${oldestPendingDays} d` },
                  { label: 'Files on record', value: filesOnRecord.toLocaleString('en-IN') },
                ].map((stat) => (
                  <div key={stat.label} className={dailyQueueStatClass}>
                    <dt className="truncate text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{stat.label}</dt>
                    <dd className="mt-1 truncate font-mono text-base font-semibold leading-tight tabular-nums text-foreground">{stat.value}</dd>
                  </div>
                ))}
              </dl>
            </div>

            <div className="bg-muted/40 px-4 py-2.5 sm:px-5">
            <BtToolbar
              framed={false}
              search={
                <ToolbarSearch
                  className="flex-1 sm:w-72 sm:flex-none"
                  placeholder="Search number, project, department, party"
                  value={searchTerm}
                  onChange={setSearchTerm}
                />
              }
              controls={
                <>
                  <ToolbarSelect
                    label="Period"
                    value={rangePreset === 'all' ? '' : rangePreset}
                    onChange={(value) => setRangePreset((value || 'all') as DRDatePreset)}
                    options={DR_DATE_PRESETS.filter((preset) => preset.value !== 'all')}
                    allLabel="All time"
                  />
                  <ToolbarSelect label="Project" value={projectFilter} onChange={setProjectFilter} options={projectOptions} allLabel="All projects" />
                  <ToolbarSelect label="Department" value={departmentFilter} onChange={setDepartmentFilter} options={departmentOptions} allLabel="All departments" />
                </>
              }
              activeCount={activeFilterCount}
              onClear={() => {
                setSearchTerm('');
                setProjectFilter('');
                setDepartmentFilter('');
                setRangePreset('all');
              }}
            />
            </div>
          </section>
          <TabsContent value="pending" className="mt-0">
            {renderTable(pendingUploads, 'pending')}
          </TabsContent>
          <TabsContent value="uploaded" className="mt-0">
            {renderTable(uploadedList, 'uploaded')}
          </TabsContent>
          <TabsContent value="missing" className="mt-0">
            {renderTable(missingList, 'missing')}
          </TabsContent>
        </Tabs>
      </div>

      <RequisitionDocumentDialog
        isOpen={isDialogOpen}
        onOpenChange={setIsDialogOpen}
        requisition={selectedRequisition}
        onUploadComplete={refreshRequisitions}
        canEdit={canUpload}
        canDownload={canDownload}
      />

      {viewing && (
        <ViewDailyRequisitionDialog
          isOpen
          onOpenChange={(open) => !open && setViewing(null)}
          entry={requisitions.find((req) => req.id === viewing.id) ?? viewing}
          projects={projects}
          departments={departments}
          onActionComplete={refreshRequisitions}
        />
      )}
    </>
  );
}
