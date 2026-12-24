"use client";

/**
 * The files of a project's document library as a list: what each one is, the BOQ item or indent it
 * belongs to, and who added it when. Search, filters, paging and export go by what the filters leave,
 * whichever page of it is on screen.
 */

import { useDeferredValue, useMemo, useRef } from "react";
import Link from "next/link";
import { Eye, SearchX, Trash2 } from "lucide-react";
import { FileFamilyIcon } from "@/components/project-management/mdl-file-preview";
import { MdlFilterSelect } from "@/components/project-management/mdl-form-kit";
import {
  dash,
  GRID_FRAME,
  GridHead,
  GridRow,
  lines,
  nextSort,
  number,
  PERSON_COLUMN,
  plural,
  showTop,
  sortFromValue,
  sortOptions,
  sortValue,
  TEXT_COLUMN,
  type GridColumn,
  type ListSort,
} from "@/components/project-management/mdl-list-parts";
import { PmExportButton } from "@/components/project-management/pm-export-button";
import { PmDataList, PmEmptyState, type PmListColumn } from "@/components/project-management/pm-shell";
import { usePaging } from "@/components/project-management/use-paging";
import { FilterBar } from "@/components/shared/filter-bar";
import { Pager } from "@/components/shared/pager";
import { TableCard } from "@/components/shared/table-card";
import { Button } from "@/components/ui/button";
import { Table, TableBody } from "@/components/ui/table";
import { formatMdlDate } from "@/lib/mdl";
import { pmMdlFileName } from "@/lib/mdl-drawing-items";
import type { DocumentCategory, ProjectManagementDocument } from "@/lib/project-management-documents";
import {
  DOCUMENT_SORTS,
  documentMatches,
  documentOptions,
  documentSheet,
  LINK_LABEL,
  linkTypeOf,
  NO_DOCUMENT_FILTERS,
  sortDocuments,
  uploadedOn,
  type DocumentFilters,
  type DocumentSortKey,
} from "@/lib/project-management-mdl-documents";
import { FILE_FAMILY_LABEL, fileTypeLabel, formatFileSize } from "@/lib/project-management-mdl-files";
import { activeFilterCount } from "@/lib/project-management-mdl-register";
import type { DrawingProject } from "@/lib/project-management-mdl-service";

/** What is being asked of the list. The page holds it, so it stays when another category is opened. */
export interface DocumentListState {
  filters: DocumentFilters;
  sort: ListSort<DocumentSortKey>;
}

export const newDocumentList = (): DocumentListState => ({
  filters: NO_DOCUMENT_FILTERS,
  sort: { key: "newest", descending: false },
});

type Row = ProjectManagementDocument;

export function MdlDocumentList({
  category,
  documents,
  all,
  state,
  onStateChange,
  project,
  today,
  userId,
  canDelete,
  mayOpenItem,
  onOpen,
  onDelete,
}: {
  /** The one on screen; `null` for every category, which then has a column. */
  category: DocumentCategory | null;
  /** Newest first; the page shows something else while there are none. */
  documents: Row[];
  /** Those of every category: what was filtered by in one still reads in the next. */
  all: Row[];
  state: DocumentListState;
  onStateChange: (state: DocumentListState) => void;
  project: DrawingProject;
  /** 'YYYY-MM-DD' on the reader's calendar. */
  today: string;
  userId: string | undefined;
  canDelete: boolean;
  /** Whether the BOQ item a document is linked to can be opened. */
  mayOpenItem: boolean;
  onOpen: (entry: Row) => void;
  onDelete: (entry: Row) => void;
}) {
  const tableRef = useRef<HTMLTableElement>(null);
  const topRef = useRef<HTMLDivElement>(null);

  const { filters, sort } = state;
  // Typing stays quick on a long list: the rows follow a moment later.
  const applied = useDeferredValue(filters);
  const options = useMemo(() => documentOptions(all), [all]);
  const shown = useMemo(
    () =>
      sortDocuments(
        documents.filter((entry) => documentMatches(entry, applied)),
        sort.key,
        sort.descending ? "desc" : "asc",
      ),
    [documents, applied, sort],
  );
  const paging = usePaging(shown);

  const change = (changes: Partial<DocumentListState>) => {
    onStateChange({ ...state, ...changes });
    paging.pager.onPage(1);
  };
  const changeFilters = (changes: Partial<DocumentFilters>) => change({ filters: { ...filters, ...changes } });
  const clear = () => changeFilters(NO_DOCUMENT_FILTERS);

  /* ── columns ── */

  const file = (entry: Row) => (
    <button
      type="button"
      title={entry.fileName}
      onClick={() => onOpen(entry)}
      className="flex min-h-9 w-full min-w-0 items-center gap-2 rounded-sm text-left font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <FileFamilyIcon name={entry.fileName} />
      <span className="line-clamp-2 min-w-0 [overflow-wrap:anywhere]">{entry.fileName || "Unnamed file"}</span>
    </button>
  );
  const linked = (entry: Row) => {
    const type = linkTypeOf(entry);
    if (type === "None") return dash;
    // The number and description of an item, or an indent's number: what it is shows by itself.
    const label = entry.linkedLabel || LINK_LABEL[type];
    return mayOpenItem && type === "BOQ Item" && entry.linkedId ? (
      <Link
        href={`/project-management/boq/item/${encodeURIComponent(entry.linkedId)}?project=${encodeURIComponent(project.id)}`}
        title={label}
        className="line-clamp-2 rounded-sm text-primary [overflow-wrap:anywhere] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {label}
      </Link>
    ) : (
      lines(label)
    );
  };
  const size = (entry: Row) => formatFileSize(entry.fileSize);
  const addedOn = (entry: Row) => formatMdlDate(uploadedOn(entry));
  const actions = (entry: Row, withLabels: boolean) => (
    <div className={withLabels ? "flex w-full gap-2" : "flex justify-end gap-1"}>
      <Button
        type="button"
        variant={withLabels ? "outline" : "ghost"}
        size={withLabels ? "sm" : "icon"}
        className={withLabels ? undefined : "h-9 w-9"}
        aria-label={`Open ${entry.fileName}`}
        title="Open the file"
        onClick={() => onOpen(entry)}
      >
        <Eye className={withLabels ? "mr-1.5 h-4 w-4" : "h-4 w-4"} aria-hidden="true" />
        {withLabels ? "Open" : null}
      </Button>
      {canDelete ? (
        <Button
          type="button"
          variant={withLabels ? "outline" : "ghost"}
          size={withLabels ? "sm" : "icon"}
          className={withLabels ? "text-rose-600" : "h-9 w-9 text-rose-600 hover:text-rose-700"}
          aria-label={`Delete ${entry.fileName}`}
          title="Delete the file"
          onClick={() => onDelete(entry)}
        >
          <Trash2 className={withLabels ? "mr-1.5 h-4 w-4" : "h-4 w-4"} aria-hidden="true" />
          {withLabels ? "Delete" : null}
        </Button>
      ) : null}
    </div>
  );

  // On a small screen the end of this row scrolls out of view first, so what matters least is there.
  const columns: GridColumn<Row, DocumentSortKey>[] = [
    { header: "File", className: "min-w-[12rem] max-w-[26rem] whitespace-normal", pin: "left", sortKey: "name", cell: file },
    ...(category
      ? []
      : [{ header: "Category", className: "whitespace-normal", sortKey: "category" as const, cell: (entry: Row) => entry.category || dash }]),
    { header: "Linked to", className: "min-w-[9rem] max-w-[20rem] whitespace-normal", sortKey: "link", cell: linked },
    { header: "Uploaded by", className: PERSON_COLUMN, sortKey: "uploader", cell: (entry) => lines(entry.uploadedByName) },
    { header: "Uploaded on", sortKey: "uploaded", cell: addedOn },
    { header: "Type", sortKey: "type", cell: (entry) => fileTypeLabel(entry.fileName) },
    { header: "Size", align: "right", className: "tabular-nums", sortKey: "size", cell: size },
    { header: "Remarks", className: TEXT_COLUMN, cell: (entry) => lines(entry.remarks) },
    { header: "Actions", align: "right", className: "w-24 py-0", pin: "right", cell: (entry) => actions(entry, false) },
  ];

  const cardColumns: PmListColumn<Row>[] = [
    { header: "File", mobile: "title", cell: file },
    // Lines of their own on a phone: beside a label they would be cut, and there is no hover to read them by.
    { header: "Linked to", mobile: "title", cell: (entry) => (linkTypeOf(entry) === "None" ? null : linked(entry)) },
    { header: "Remarks", mobile: "title", cell: (entry) => entry.remarks || null },
    ...(category ? [] : [{ header: "Category", cell: (entry: Row) => entry.category || "—" }]),
    { header: "Type", cell: (entry) => fileTypeLabel(entry.fileName) },
    { header: "Size", cell: size },
    { header: "Uploaded by", cell: (entry) => entry.uploadedByName || "—" },
    { header: "Uploaded on", cell: addedOn },
    { header: "Actions", mobile: "footer", cell: (entry) => actions(entry, true) },
  ];

  /* ── the list ── */

  const name = category ?? "Documents";
  return (
    <>
      <div ref={topRef} className="scroll-mt-20" />
      <TableCard
        scroll="natural"
        toolbar={
          <FilterBar
            // On a phone the count and the buttons share a line of their own, at its two ends.
            className="max-sm:[&>div:last-child]:grow"
            search={{
              value: filters.q,
              onChange: (q) => changeFilters({ q }),
              placeholder: "File, item, remark, person…",
              label: "Search the documents",
            }}
            activeCount={activeFilterCount(filters)}
            onClear={clear}
            summary={
              shown.length === documents.length
                ? plural(documents.length, "document")
                : `${number(shown.length)} of ${plural(documents.length, "document")}`
            }
            actions={
              <PmExportButton
                filename={pmMdlFileName(project.projectName, today, category ? `Documents-${category}` : name).replace(/\.xlsx$/, "")}
                sheetName={name}
                disabled={!shown.length}
                build={() => documentSheet(shown)}
              />
            }
          >
            {options.families.length > 1 ? (
              <MdlFilterSelect
                label="Type"
                value={filters.family}
                options={options.families.map((value) => ({ value, label: FILE_FAMILY_LABEL[value] }))}
                onChange={(family) => changeFilters({ family: family as DocumentFilters["family"] })}
              />
            ) : null}
            {options.linkedTypes.length > 1 ? (
              <MdlFilterSelect
                label="Linked to"
                value={filters.linkedType}
                options={options.linkedTypes.map((value) => ({ value, label: LINK_LABEL[value] }))}
                onChange={(linkedType) => changeFilters({ linkedType: linkedType as DocumentFilters["linkedType"] })}
              />
            ) : null}
            {options.uploaders.length > 1 ? (
              <MdlFilterSelect
                label="Uploaded by"
                value={filters.uploadedBy}
                options={[
                  ...options.uploaders.filter(({ id }) => id === userId).map(({ id }) => ({ value: id, label: "Me" })),
                  ...options.uploaders.filter(({ id }) => id !== userId).map(({ id, name: person }) => ({ value: id, label: person })),
                ]}
                onChange={(uploadedBy) => changeFilters({ uploadedBy })}
              />
            ) : null}
            {/* The table's headings sort on a desktop; cards have none. */}
            <MdlFilterSelect
              className="sm:hidden"
              label="Sort by"
              none="newest first"
              value={sortValue(sort, "newest")}
              options={sortOptions(DOCUMENT_SORTS)}
              onChange={(value) => change({ sort: sortFromValue(value, "newest") })}
            />
          </FilterBar>
        }
        footer={
          shown.length > 25 ? (
            <Pager
              {...paging.pager}
              onPage={(page) => {
                paging.pager.onPage(page);
                showTop(tableRef.current, topRef.current);
              }}
            />
          ) : undefined
        }
      >
        {shown.length ? (
          <>
            <Table ref={tableRef} stickyHeader containerClassName={GRID_FRAME} aria-label={name}>
              <GridHead columns={columns} sort={sort} onSort={(key) => change({ sort: nextSort(sort, key, "newest") })} />
              <TableBody>
                {paging.rows.map((entry) => (
                  <GridRow key={entry.id} row={entry} columns={columns} />
                ))}
              </TableBody>
            </Table>
            <div className="bg-muted/20 p-2.5 sm:hidden">
              <PmDataList cardsOnly rows={paging.rows} columns={cardColumns} />
            </div>
          </>
        ) : (
          <PmEmptyState
            icon={SearchX}
            title="No document matches these filters"
            description="Change the search or a filter to see more."
            action={
              <Button variant="outline" onClick={clear}>
                Clear filters
              </Button>
            }
          />
        )}
      </TableCard>
    </>
  );
}
