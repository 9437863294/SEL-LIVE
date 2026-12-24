"use client";

/**
 * One register of Project Controls — risks, issues, NCR, safety or milestones: its figures, the risk
 * matrix, the list with its filters, and the dialogs that show, raise and change a record. What
 * differs between the five comes from `CONTROL_REGISTERS` and the settings.
 */

import { useContext, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, ChevronDown, ClipboardList, Info, Plus, Power, SearchX, Settings, X } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import {
  ControlsGate,
  ControlsPage,
  CONTROLS_GRADIENT,
  REGISTER_ICONS,
  RiskBandChip,
  Segmented,
  StripSkeleton,
  controlsHref,
  countRecords,
  recordNoun,
  useToday,
  type ControlsData,
} from "@/components/project-management/controls/controls-ui";
import { FigureStrip } from "@/components/project-management/controls/figure-strip";
import { RecordFormDialog } from "@/components/project-management/controls/record-form-dialog";
import { RecordViewDialog, type RecordPlace } from "@/components/project-management/controls/record-view-dialog";
import { registerColumns } from "@/components/project-management/controls/register-table";
import { RiskBandList, RiskMatrix } from "@/components/project-management/controls/risk-matrix";
import { useControlsData } from "@/components/project-management/controls/use-controls-data";
import { useAddRequest, useControlFilters, useOpenRecord } from "@/components/project-management/controls/use-controls-url";
import { useFocusReturn } from "@/components/project-management/controls/use-focus-return";
import { DprGradientChip } from "@/components/project-management/dpr/reports-parts";
import { PmExportButton } from "@/components/project-management/pm-export-button";
import { PmAccessDenied, PmStateCard } from "@/components/project-management/pm-page-states";
import { PmDataList, PmEmptyState, PmTableFoot } from "@/components/project-management/pm-shell";
import { usePaging } from "@/components/project-management/use-paging";
import { FilterBar } from "@/components/shared/filter-bar";
import { ListSortControl } from "@/components/shared/list-sort-control";
import { Pager } from "@/components/shared/pager";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { ToastAction } from "@/components/ui/toast";
import { PmProjectScopeContext } from "@/hooks/pm-project-scope-context";
import { useIsMobile } from "@/hooks/use-mobile";
import { useToast } from "@/hooks/use-toast";
import { formatINR } from "@/lib/bill-tracking/money";
import type { SortSetting } from "@/lib/list-sort";
import {
  CONTROL_REGISTERS,
  controlsExport,
  type ControlRecord,
  type ControlRegisterKey,
} from "@/lib/project-management-controls";
import {
  NOT_SET,
  NO_CONTROL_FILTERS,
  controlCategories,
  controlFigures,
  controlGrades,
  controlOwners,
  controlSortFields,
  countControlFilters,
  defaultControlSort,
  filterControlRecords,
  filtersInScope,
  riskBandTotals,
  riskMatrix,
  sortControlRecords,
  type ControlDueFilter,
  type ControlFilters,
  type ControlFormMode,
  type ControlScope,
} from "@/lib/project-management-controls-register";
import { cn } from "@/lib/utils";

const PAGE_ROWS = 50;

/** What an empty register is for, in the words of somebody on site. */
const PURPOSE: Readonly<Record<ControlRegisterKey, string>> = {
  risks: "Write down what could go wrong, how likely it is, and who is watching it.",
  issues: "Write down what is holding the work up, who is dealing with it, and by when.",
  ncr: "Write down work or material that does not meet the specification, and follow it until it is put right.",
  safety: "Write down unsafe acts, near misses and injuries, and what was done about each.",
  milestones: "Write down the dates the project has promised, and see how far each has moved.",
};

/* ── Risk matrix ────────────────────────────────────────────────────────────────────────────── */

function MatrixCard({
  rows,
  filters,
  showExposure,
  onChange,
}: {
  /** The risks the other filters let through, so a cell's count is what choosing it shows. */
  rows: readonly ControlRecord[];
  filters: ControlFilters;
  showExposure: boolean;
  onChange: (filters: ControlFilters) => void;
}) {
  const isPhone = useIsMobile();
  const [choice, setChoice] = useState<boolean | null>(null);
  // Open where there is room for it; a phone starts with the list and has the counts on the bar.
  const isOpen = choice ?? !isPhone;
  const totals = riskBandTotals(rows);
  const { cell } = filters;

  return (
    <section aria-labelledby="risk-matrix-title" className="rounded-2xl border border-border/60 bg-card shadow-sm">
      <h2 id="risk-matrix-title">
        <button
          type="button"
          aria-expanded={isOpen}
          onClick={() => setChoice(!isOpen)}
          className="flex min-h-12 w-full min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5 rounded-2xl px-4 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-5"
        >
          <span className="text-[15px] font-semibold tracking-tight">Risk matrix</span>
          {isOpen ? null : (
            <span className="flex flex-wrap items-center gap-1">
              {totals
                .filter(({ count }) => count > 0)
                .map(({ band, count, scores }) => (
                  <span key={band} className="inline-flex items-center gap-1 text-xs font-semibold tabular-nums">
                    {count}
                    <RiskBandChip score={Number(scores.split("–")[0])} className="px-1.5" />
                  </span>
                ))}
            </span>
          )}
          <ChevronDown className={cn("ml-auto h-4 w-4 shrink-0 text-muted-foreground transition-transform", isOpen && "rotate-180")} aria-hidden="true" />
        </button>
      </h2>
      {isOpen ? (
        <div className="grid grid-cols-1 items-center gap-4 px-4 pb-4 sm:px-5 sm:pb-5 lg:grid-cols-[minmax(0,1fr)_15rem]">
          <RiskMatrix
            matrix={riskMatrix(rows)}
            caption="Risks by probability and impact. Choose a cell to list its risks."
            selected={cell}
            onSelect={(next) => onChange({ ...filters, cell: next, grade: "" })}
          />
          <RiskBandList
            totals={totals}
            showExposure={showExposure}
            selected={filters.grade}
            onSelect={(band) => onChange({ ...filters, grade: band, cell: null })}
            className="lg:grid-cols-1"
          />
        </div>
      ) : null}
    </section>
  );
}

/* ── Filters ────────────────────────────────────────────────────────────────────────────────── */

const ANY = "__any__";

function FilterSelect({
  label,
  any,
  value,
  options,
  onChange,
}: {
  /** Read out: "Category". */
  label: string;
  /** "All categories". */
  any: string;
  value: string;
  options: ReadonlyArray<{ value: string; label: string }>;
  onChange: (value: string) => void;
}) {
  // One set by a link stays in the list, or the box would be blank and could not be read.
  const isListed = !value || options.some((option) => option.value === value);
  return (
    <Select value={value || ANY} onValueChange={(next) => onChange(next === ANY ? "" : next)}>
      <SelectTrigger aria-label={label} className="text-left sm:w-40">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ANY}>{any}</SelectItem>
        {isListed ? null : <SelectItem value={value}>{value.replace(/^name:/, "")}</SelectItem>}
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/* ── States ─────────────────────────────────────────────────────────────────────────────────── */

function RegisterSkeleton({ register }: { register: ControlRegisterKey }) {
  return (
    <div className="space-y-4" role="status">
      <StripSkeleton />
      {register === "risks" ? <Skeleton className="hidden h-80 rounded-2xl md:block" /> : null}
      <div className="flex flex-wrap gap-2">
        <Skeleton className="h-11 w-full rounded-xl sm:w-72" />
        <Skeleton className="h-10 w-full rounded-md sm:w-64" />
      </div>
      <div className="space-y-2.5 rounded-lg border border-border/60 bg-card p-3">
        {Array.from({ length: 7 }, (_, index) => (
          <Skeleton key={index} className="h-9 rounded-md" />
        ))}
      </div>
      <span className="sr-only">Loading the register…</span>
    </div>
  );
}

/** A register the settings have switched off; its records are kept, but not shown or added to. */
function RegisterOff({ register, data }: { register: ControlRegisterKey; data: ControlsData }) {
  const mappingId = data.project?.mappingId ?? "";
  return (
    <PmStateCard
      icon={Power}
      title={`The ${CONTROL_REGISTERS[register].label} register is switched off`}
      text="This register is not in use. Anything recorded in it is kept, and is back as soon as it is switched on again."
      action={
        <>
          {data.rights.viewSettings ? (
            <Button asChild>
              <Link href={controlsHref("settings", mappingId)}>
                <Settings className="mr-2 h-4 w-4" aria-hidden="true" />
                Project Controls settings
              </Link>
            </Button>
          ) : null}
          <Button asChild variant="outline">
            <Link href={controlsHref("", mappingId)}>Go to Project Controls</Link>
          </Button>
        </>
      }
    />
  );
}

/** An address that names no register of the module. */
export function UnknownRegister() {
  const scope = useContext(PmProjectScopeContext);
  const mappingId = scope?.mappingId ?? "";
  const project = scope?.globalProjectId ? { mappingId, globalProjectId: scope.globalProjectId, name: scope.projectName } : null;
  return (
    <ControlsPage title="Register not found" icon={ClipboardList} project={project}>
      <PmStateCard
        icon={SearchX}
        title="There is no such register"
        text="The address may be mistyped, or the link may be an old one. Choose a register from Project Controls."
        action={
          <Button asChild>
            <Link href={controlsHref("", mappingId)}>Go to Project Controls</Link>
          </Button>
        }
      />
    </ControlsPage>
  );
}

/** A link to a record that is not in this register, or not anywhere any more. */
function MissingRecord({ record, mappingId, onDismiss }: { record: ControlRecord | undefined; mappingId: string; onDismiss: () => void }) {
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-800">
      <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1 basis-[14rem]">
        {record
          ? `${record.number} is in another register: ${CONTROL_REGISTERS[record.register].label}.`
          : "The record this link opens is not here. It may have been deleted, or belong to another project."}
      </span>
      {record ? (
        <Button asChild variant="outline" size="sm" className="bg-card">
          <Link href={controlsHref(record.register, mappingId, { record: record.id })}>
            Open {record.number}
            <ArrowRight className="ml-1.5 h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </Button>
      ) : null}
      <Button type="button" variant="ghost" size="icon" className="h-9 w-9 text-amber-800" onClick={onDismiss} aria-label="Dismiss">
        <X className="h-4 w-4" aria-hidden="true" />
      </Button>
    </div>
  );
}

/* ── The register ───────────────────────────────────────────────────────────────────────────── */

interface FormRequest {
  mode: ControlFormMode;
  record: ControlRecord | null;
}
const NEW_RECORD: FormRequest = { mode: "add", record: null };

export function RegisterView({ register }: { register: ControlRegisterKey }) {
  const data = useControlsData();
  const { user } = useAuth();
  const { toast } = useToast();
  const today = useToday();
  const [filters, setFilters] = useControlFilters(register);
  const [chosenSort, setChosenSort] = useState<SortSetting | null>(null);
  const { recordId, open, step, close } = useOpenRecord();
  const isAddWanted = useAddRequest();
  const [request, setForm] = useState<FormRequest | null>(isAddWanted ? NEW_RECORD : null);

  const { project, rights, settings } = data;
  // The address may ask for a new record on behalf of somebody who may not add one.
  const form = request?.record || rights.add ? request : null;
  const { dueSoonDays } = settings;
  const definition = CONTROL_REGISTERS[register];
  const { enabled, fieldModes, categories } = settings.registers[register];
  const mappingId = project?.mappingId ?? "";
  const isReady = !data.isLoading && rights.view && project !== null && enabled;

  const records = useMemo(() => data.records.filter((record) => record.register === register), [data.records, register]);
  const shown = useMemo(
    () =>
      sortControlRecords(
        filterControlRecords(records, filters, today, dueSoonDays),
        register,
        chosenSort ?? defaultControlSort(register, settings),
        controlSortFields(register, settings),
      ),
    [records, filters, today, dueSoonDays, register, chosenSort, settings],
  );
  const paging = usePaging(shown, PAGE_ROWS);
  const figures = useMemo(() => controlFigures(register, records, settings, today), [register, records, settings, today]);

  /* ── Filters and order ────────────────────────────────────────────────────────────────────── */

  const countIn = (next: ControlFilters) => filterControlRecords(records, next, today, dueSoonDays).length;
  const scopes: Array<{ value: ControlScope; label: string; count: number }> = [
    { value: "open" as const, label: "Open" },
    { value: "closed" as const, label: definition.closed[0]! },
    { value: "all" as const, label: "All" },
  ].map((scope) => ({ ...scope, count: countIn(filtersInScope(register, filters, scope.value)) }));

  const set = (changes: Partial<ControlFilters>) => setFilters({ ...filters, ...changes });
  const setScope = (scope: ControlScope) => setFilters(filtersInScope(register, filters, scope));
  const isFiltered = countControlFilters(filters) > 0 || filters.search.trim() !== "";
  const clear = () => setFilters({ ...NO_CONTROL_FILTERS, scope: filters.scope });

  const defaultSort = defaultControlSort(register, settings);
  const sort = chosenSort ?? defaultSort;
  const statusOptions = definition.statuses.filter(
    (status) => filters.scope === "all" || definition.closed.includes(status) === (filters.scope === "closed"),
  );
  const owners = controlOwners(records);
  // The signed-in person looks for their own first.
  const ownerOptions = [
    ...owners.filter((owner) => owner.key === user?.id).map((owner) => ({ value: owner.key, label: `Me — ${owner.name}` })),
    ...owners.filter((owner) => owner.key !== user?.id).map((owner) => ({ value: owner.key, label: owner.name })),
    { value: NOT_SET, label: "Nobody named" },
  ];
  const grades = register === "risks" ? null : controlGrades(register);

  /* ── The open record ──────────────────────────────────────────────────────────────────────── */

  const linked = recordId ? data.records.find((record) => record.id === recordId) : undefined;
  const opened = linked?.register === register ? linked : undefined;
  const position = opened ? shown.findIndex((record) => record.id === opened.id) : -1;
  const place: RecordPlace | null =
    position < 0
      ? null
      : {
          position: position + 1,
          total: shown.length,
          previous: shown[position - 1]?.id ?? null,
          next: shown[position + 1]?.id ?? null,
        };

  const rememberFocus = useFocusReturn(isReady && (form !== null || opened !== undefined));
  const show = (id: string) => {
    rememberFocus();
    open(id);
  };
  const add = () => {
    rememberFocus();
    setForm(NEW_RECORD);
  };

  const afterSave = (saved: ControlRecord, mode: ControlFormMode) => {
    setForm(null);
    if (form?.record && form.record.id !== saved.id) {
      // Made anew from a record somebody deleted meanwhile. It takes that one's place in the address,
      // once the form's own history entry has gone.
      window.addEventListener("popstate", () => step(saved.id), { once: true });
    }
    const outcome: Record<ControlFormMode, string> = {
      add: "added",
      edit: "saved",
      close: register === "milestones" ? "marked achieved" : "closed",
      reopen: "reopened",
    };
    toast({
      title: `${saved.number} ${outcome[mode]}`,
      description: String(saved.values.title ?? ""),
      ...(mode === "add"
        ? {
            action: (
              <ToastAction altText={`Open ${saved.number}`} onClick={() => open(saved.id)}>
                Open
              </ToastAction>
            ),
          }
        : {}),
    });
  };

  /* ── The page ─────────────────────────────────────────────────────────────────────────────── */

  const noun = recordNoun(register);
  const Icon = REGISTER_ICONS[register];
  const exposure = shown.reduce((sum, record) => sum + (Number(record.values.costExposure) || 0), 0);
  const elsewhere = filters.scope === "all" ? 0 : scopes[2]!.count - shown.length;

  const addButton = rights.add ? (
    <Button type="button" onClick={add}>
      <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
      Add {noun}
    </Button>
  ) : null;
  const actions =
    isReady && (rights.export || rights.add) ? (
      <>
        {rights.export ? (
          <PmExportButton
            filename={`${project.name} ${definition.label} ${today}`}
            sheetName={definition.label}
            disabled={shown.length === 0}
            build={() => controlsExport(register, shown, settings)}
          />
        ) : null}
        {addButton}
      </>
    ) : undefined;

  const showAll = (
    <Button type="button" variant="outline" onClick={() => setScope("all")}>
      Show all
    </Button>
  );
  const empty = isFiltered ? (
    <PmEmptyState
      icon={SearchX}
      title={`No ${recordNoun(register, 2)} match`}
      description={
        elsewhere > 0
          ? `${countRecords(register, elsewhere)} outside this view ${elsewhere === 1 ? "matches" : "match"} the same search and filters.`
          : "Change the search or the filters, or clear them to see the whole list."
      }
      action={
        <div className="flex flex-wrap justify-center gap-2">
          {elsewhere > 0 ? showAll : null}
          <Button type="button" variant="outline" onClick={clear}>
            Clear filters
          </Button>
        </div>
      }
    />
  ) : (
    <PmEmptyState
      icon={Icon}
      title={filters.scope === "open" ? "Nothing open" : `Nothing ${definition.closed[0]!.toLowerCase()} yet`}
      description={`${countRecords(register, records.length)} ${records.length === 1 ? "is" : "are"} in the register.`}
      action={showAll}
    />
  );

  return (
    <>
      <ControlsPage title={definition.label} icon={Icon} project={project} actions={actions}>
        <ControlsGate
          data={data}
          what={`see its ${recordNoun(register, 2)}`}
          loading={<RegisterSkeleton register={register} />}
          denied={<PmAccessDenied what="see the Project Controls registers" />}
        >
          {!enabled ? (
            <RegisterOff register={register} data={data} />
          ) : (
            <>
              {recordId && !opened ? <MissingRecord record={linked} mappingId={mappingId} onDismiss={close} /> : null}
              {records.length === 0 ? (
                <section className="flex flex-col items-center gap-2 rounded-2xl border border-border/60 bg-card px-5 py-12 text-center shadow-sm sm:py-16">
                  <DprGradientChip icon={Icon} colours={CONTROLS_GRADIENT} className="h-14 w-14 rounded-2xl shadow-md" iconClassName="h-7 w-7" />
                  <h2 className="mt-2 text-base font-bold">No {recordNoun(register, 2)} recorded yet</h2>
                  <p className="max-w-md text-sm text-muted-foreground">{PURPOSE[register]}</p>
                  {addButton ? <div className="mt-3">{addButton}</div> : null}
                </section>
              ) : (
                <>
                  <FigureStrip label={`${definition.label} at a glance`} figures={figures} />
                  {register === "risks" ? (
                    <MatrixCard
                      rows={filterControlRecords(records, { ...filters, cell: null, grade: "" }, today, dueSoonDays)}
                      filters={filters}
                      showExposure={fieldModes.costExposure !== "hidden"}
                      onChange={setFilters}
                    />
                  ) : null}

                  <div className="space-y-3">
                    <Segmented
                      label="Which records to list"
                      value={filters.scope}
                      options={scopes}
                      onChange={setScope}
                      className="sm:inline-flex"
                      itemClassName="sm:flex-none"
                    />
                    <FilterBar
                      search={{
                        value: filters.search,
                        onChange: (search) => set({ search }),
                        placeholder: `Search ${recordNoun(register, 2)}…`,
                        label: `Search ${recordNoun(register, 2)} by number, title or anything written in them`,
                      }}
                      activeCount={countControlFilters(filters)}
                      onClear={clear}
                      summary={
                        <span role="status">
                          {shown.length === records.length
                            ? countRecords(register, records.length)
                            : `${shown.length.toLocaleString("en-IN")} of ${countRecords(register, records.length)}`}
                        </span>
                      }
                    >
                      {statusOptions.length > 1 ? (
                        <FilterSelect
                          label="Status"
                          any="All statuses"
                          value={filters.status}
                          options={statusOptions.map((status) => ({ value: status, label: status }))}
                          onChange={(status) => set({ status })}
                        />
                      ) : null}
                      {grades ? (
                        <FilterSelect
                          label={grades.label}
                          any={register === "issues" ? "All priorities" : register === "ncr" ? "All severities" : "All types"}
                          value={filters.grade}
                          options={grades.options.map((grade) => ({ value: grade, label: grade }))}
                          onChange={(grade) => set({ grade })}
                        />
                      ) : null}
                      {fieldModes.category === "hidden" ? null : (
                        <FilterSelect
                          label="Category"
                          any="All categories"
                          value={filters.category}
                          options={[
                            ...controlCategories(records, categories).map((category) => ({ value: category, label: category })),
                            { value: NOT_SET, label: "No category" },
                          ]}
                          onChange={(category) => set({ category })}
                        />
                      )}
                      {fieldModes.owner === "hidden" ? null : (
                        <FilterSelect
                          label="Responsible person"
                          any="Everybody"
                          value={filters.owner}
                          options={ownerOptions}
                          onChange={(owner) => set({ owner })}
                        />
                      )}
                      {filters.scope === "closed" || fieldModes[definition.dueField] === "hidden" ? null : (
                        <FilterSelect
                          label="Due"
                          any="Any date"
                          value={filters.due}
                          options={[
                            { value: "overdue", label: "Overdue" },
                            { value: "soon", label: `Due in ${dueSoonDays} day${dueSoonDays === 1 ? "" : "s"}` },
                            { value: "later", label: "Due later" },
                            { value: "none", label: "No date" },
                          ]}
                          onChange={(due) => set({ due: due as ControlDueFilter })}
                        />
                      )}
                      <ListSortControl
                        control={{
                          sort,
                          fields: controlSortFields(register, settings),
                          setField: (field) => setChosenSort({ ...sort, field }),
                          toggleDirection: () => setChosenSort({ ...sort, direction: sort.direction === "asc" ? "desc" : "asc" }),
                          reset: () => setChosenSort(null),
                          atConfiguredDefault: sort.field === defaultSort.field && sort.direction === defaultSort.direction,
                        }}
                      />
                    </FilterBar>
                  </div>

                  <PmDataList
                    rows={paging.rows}
                    columns={registerColumns({
                      register,
                      scope: filters.scope,
                      settings,
                      today,
                      hrefFor: (id) => controlsHref(register, mappingId, { record: id }),
                      onOpen: show,
                    })}
                    onRowClick={(record) => show(record.id)}
                    dense
                    empty={empty}
                    foot={
                      exposure > 0 && fieldModes.costExposure !== "hidden" ? (
                        <PmTableFoot
                          left={countRecords(register, shown.length)}
                          right={
                            <>
                              Cost exposure <b className="font-semibold tabular-nums text-foreground">{formatINR(exposure)}</b>
                            </>
                          }
                        />
                      ) : undefined
                    }
                  />
                  {shown.length > PAGE_ROWS ? <Pager {...paging.pager} /> : null}
                </>
              )}
            </>
          )}
        </ControlsGate>
      </ControlsPage>

      {isReady && opened && !form ? (
        <RecordViewDialog
          data={data}
          record={opened}
          today={today}
          place={place}
          onStep={step}
          onAct={(mode) => setForm({ mode, record: opened })}
          onDeleted={(record) => {
            close();
            toast({ title: `${record.number} deleted` });
          }}
          onClose={close}
        />
      ) : null}
      {isReady && form ? (
        <RecordFormDialog
          key={`${form.mode} ${form.record?.id ?? ""}`}
          data={data}
          register={register}
          mode={form.mode}
          record={form.record}
          today={today}
          onClose={() => setForm(null)}
          onSaved={afterSave}
        />
      ) : null}
    </>
  );
}
