"use client";

/**
 * Settings › Clients: the companies the projects are executed for, with their tax numbers, contact
 * and contract terms — searched, filtered, sorted and exported — each with edit and delete.
 *
 * Presentational only: the page loads the clients, holds the permissions and runs every write
 * (`onSave`, `onDelete`), so this renders the same with made-up data in a browser probe.
 */

import { useMemo, useState } from "react";
import { Building2, Plus, Search } from "lucide-react";
import { ClientDialog, type ClientDialogProps } from "@/components/project-management/client-dialog";
import { PmExportButton } from "@/components/project-management/pm-export-button";
import { PmStateCard } from "@/components/project-management/pm-page-states";
import { PmDataList, PmEmptyState, type PmListColumn } from "@/components/project-management/pm-shell";
import {
  CELL_DASH,
  DeleteRecordDialog,
  PINNED_COLUMN,
  RegisterFilter,
  RowActions,
  cellText,
  useRegisterSort,
} from "@/components/project-management/register-tools";
import { usePaging } from "@/components/project-management/use-paging";
import { FilterBar } from "@/components/shared/filter-bar";
import { ListSortControl } from "@/components/shared/list-sort-control";
import { Pager } from "@/components/shared/pager";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { localToday } from "@/lib/project-management-projects-register";
import {
  DEFAULT_CLIENT_SORT,
  NO_CLIENT_FILTERS,
  buildClientRows,
  clientColumns,
  clientExport,
  clientSortFields,
  filterClientRows,
  sortClientRows,
  type ClientColumn,
  type ClientFilters,
  type ClientRecord,
  type ClientRow,
} from "@/lib/project-management-settings-clients";

/** Which client's form is open: one that exists, a new one, or none. */
export type ClientTarget = { editing: ClientRecord | null } | null;

const count = (value: number) => value.toLocaleString("en-IN");

/** A phone number or an email that can be pressed: calling the client is what it is kept for. */
const contactLink = (href: string, label: string) =>
  label ? (
    <a
      href={href}
      title={label}
      className="inline-flex max-w-[15rem] items-center underline-offset-2 hover:underline max-sm:-my-2 max-sm:min-h-9 max-sm:max-w-full"
    >
      <span className="truncate">{label}</span>
    </a>
  ) : (
    CELL_DASH
  );

function clientCell(row: ClientRow, { key, isNumber }: ClientColumn) {
  const value = row[key];
  if (isNumber) {
    return typeof value === "number" ? (
      <span className="tabular-nums">{value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</span>
    ) : (
      CELL_DASH
    );
  }
  const text = String(value ?? "");
  if (key === "contactPhone") return contactLink(`tel:${text.replace(/[^\d+]/g, "")}`, text);
  if (key === "contactEmail") return contactLink(`mailto:${text}`, text);
  return cellText(text, key === "address" || key === "inspectionRegime" ? "max-w-[16rem]" : "max-w-[12rem]");
}

export interface ClientsViewProps extends Pick<ClientDialogProps, "clients" | "setting" | "onSave"> {
  canAdd: boolean;
  canEdit: boolean;
  canDelete: boolean;
  /** The form that is open; the page opens it for "New client", which sits in the page header. */
  target: ClientTarget;
  onTargetChange: (target: ClientTarget) => void;
  /** Checks that no project is linked to the client, then deletes it. Resolves to why not, or null. */
  onDelete: (client: ClientRecord) => Promise<string | null>;
}

export function ClientsView({
  clients,
  setting,
  canAdd,
  canEdit,
  canDelete,
  target,
  onTargetChange,
  onSave,
  onDelete,
}: ClientsViewProps) {
  const label = (key: string) => setting(key).label;
  const [filters, setFilters] = useState<ClientFilters>(NO_CLIENT_FILTERS);
  const [doomed, setDoomed] = useState<ClientRecord | null>(null);
  const sorting = useRegisterSort(clientSortFields(label), DEFAULT_CLIENT_SORT);
  const { sort } = sorting;

  const rows = useMemo(() => buildClientRows(clients), [clients]);
  const shown = useMemo(() => sortClientRows(filterClientRows(rows, filters), sort), [rows, filters, sort]);
  const paging = usePaging(shown);

  const find = (id: string) => clients.find((client) => client.id === id) ?? null;
  const details = clientColumns(rows, label);
  const columns: PmListColumn<ClientRow>[] = [
    {
      header: label("name"),
      mobile: "title",
      cell: (row) => (
        <span className="block max-w-[20rem] truncate font-semibold" title={row.name}>
          {row.name}
        </span>
      ),
    },
    { header: "Status", mobile: "aside", cell: (row) => <StatusBadge status={row.status} dot /> },
    ...details.map(
      (column): PmListColumn<ClientRow> => ({
        header: column.header,
        // In the table only: on a phone card every value starts under its label.
        className: column.isNumber ? "text-right" : undefined,
        cell: (row) => clientCell(row, column),
      }),
    ),
    ...(canEdit || canDelete
      ? [
          {
            header: "Actions",
            align: "right" as const,
            mobile: "footer" as const,
            className: PINNED_COLUMN,
            cell: (row: ClientRow) => (
              <RowActions
                name={row.name}
                onEdit={
                  canEdit
                    ? () => {
                        const editing = find(row.id);
                        if (editing) onTargetChange({ editing });
                      }
                    : undefined
                }
                onDelete={canDelete ? () => setDoomed(find(row.id)) : undefined}
              />
            ),
          },
        ]
      : []),
  ];

  return (
    <>
      {rows.length === 0 ? (
        <PmStateCard
          icon={Building2}
          title="No clients yet"
          text="Add the companies the projects are executed for. Their payment and contract terms are kept here once, for every project."
          action={
            canAdd ? (
              <Button type="button" onClick={() => onTargetChange({ editing: null })}>
                <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
                New client
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <FilterBar
            search={{
              value: filters.search,
              onChange: (search) => setFilters((current) => ({ ...current, search })),
              placeholder: "Search clients…",
              label: "Search by client, GSTIN, PAN, contact, phone, email or address",
            }}
            activeCount={filters.status === NO_CLIENT_FILTERS.status ? 0 : 1}
            onClear={() => setFilters(NO_CLIENT_FILTERS)}
            summary={
              shown.length === rows.length
                ? `${count(rows.length)} client${rows.length === 1 ? "" : "s"}`
                : `${count(shown.length)} of ${count(rows.length)} clients`
            }
            actions={
              <PmExportButton
                filename={`Clients ${localToday()}`}
                sheetName="Clients"
                disabled={shown.length === 0}
                build={() => clientExport(shown, details, label("name"))}
              />
            }
          >
            <RegisterFilter
              label="Status"
              all="All statuses"
              blank="No status"
              value={filters.status}
              onChange={(status) => setFilters((current) => ({ ...current, status }))}
              choices={{
                values: ["Active", "Inactive"].filter((status) => rows.some((row) => row.status === status)),
                hasBlank: false,
              }}
            />
            <ListSortControl control={sorting} />
          </FilterBar>
          <PmDataList
            rows={paging.rows}
            columns={columns}
            dense
            maxHeightClassName="sm:max-h-[65vh]"
            empty={
              <PmEmptyState
                icon={Search}
                title="No client matches"
                description="Change the search or the status to see more."
                action={
                  <Button type="button" variant="outline" onClick={() => setFilters(NO_CLIENT_FILTERS)}>
                    Clear filters
                  </Button>
                }
              />
            }
          />
          {shown.length > 25 ? <Pager {...paging.pager} /> : null}
        </>
      )}

      <ClientDialog
        open={target !== null}
        editing={target?.editing ?? null}
        clients={clients}
        setting={setting}
        onClose={() => onTargetChange(null)}
        onSave={onSave}
      />

      <DeleteRecordDialog
        record={doomed}
        title="Delete this client?"
        describe={(client) => (
          <>
            “{client.name || "Unnamed client"}” and its contract terms will be removed for good. To stop using the client
            but keep them, edit it and set it to Inactive.
          </>
        )}
        confirmLabel="Delete client"
        onClose={() => setDoomed(null)}
        onDelete={onDelete}
      />
    </>
  );
}
