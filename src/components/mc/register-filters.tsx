"use client";

/**
 * The filter line the clearance register and the inspection call register share: search, status,
 * vendor, purchase order, date and order, then how many match and the Excel file.
 */

import type { ReactNode } from "react";
import { FilterDates } from "@/components/indent/filter-dates";
import { PmExportButton } from "@/components/project-management/pm-export-button";
import { FilterBar } from "@/components/shared/filter-bar";
import { InfoTip } from "@/components/shared/info-tip";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DOCUMENT_SORTS,
  activeDocumentFilters,
  plural,
  type DocumentFilters,
  type DocumentSort,
  type FilterOption,
} from "@/lib/project-management-mc-register";
import type { ExcelColumn } from "@/lib/report-excel";

/** A Radix `Select` cannot hold an empty value, so "every one" needs a word of its own. */
const EVERY = "all";

/** A filter over what the listed documents name; not drawn while it could not narrow the list. */
function OptionFilter({
  label,
  everything,
  value,
  options,
  onChange,
}: {
  label: string;
  /** "All vendors". */
  everything: string;
  value: string;
  options: readonly FilterOption[];
  onChange: (value: string) => void;
}) {
  if (!value && options.length < 2) return null;
  return (
    <Select value={value || EVERY} onValueChange={(next) => onChange(next === EVERY ? "" : next)}>
      <SelectTrigger aria-label={label} className="gap-2 text-left sm:max-w-[14rem]">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={EVERY}>{everything}</SelectItem>
        {/* What was filtered on may have left the list since; it stays so it can be taken off. */}
        {value && !options.some((option) => option.value === value) ? (
          <SelectItem value={value}>No longer in this list</SelectItem>
        ) : null}
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function RegisterFilters<View extends string>({
  placeholder,
  searchLabel,
  noun,
  dateLabel,
  views,
  view,
  counts,
  onView,
  filters,
  onFilters,
  vendors,
  purchaseOrders,
  sort,
  onSort,
  onClear,
  shown,
  total,
  whoMay,
  exportFile,
}: {
  placeholder: string;
  /** What the search looks through, for a screen reader. */
  searchLabel: string;
  /** "clearance", "call". */
  noun: string;
  /** The date being filtered on, for a screen reader. */
  dateLabel: string;
  /** The whole register first. */
  views: readonly { key: View; label: string }[];
  view: View;
  counts: Readonly<Record<View, number>>;
  onView: (view: View) => void;
  filters: DocumentFilters;
  onFilters: (change: Partial<DocumentFilters>) => void;
  vendors: readonly FilterOption[];
  purchaseOrders: readonly FilterOption[];
  sort: DocumentSort;
  onSort: (sort: DocumentSort) => void;
  /** Takes the search, every filter and the status off. */
  onClear: () => void;
  shown: number;
  total: number;
  /** Which right each action on the register needs. A button somebody may not use is not drawn. */
  whoMay: ReactNode;
  exportFile: {
    filename: string;
    sheetName: string;
    build: () => { columns: ExcelColumn[]; rows: Array<Record<string, unknown>> };
  };
}) {
  const activeCount = activeDocumentFilters(filters) + Number(view !== views[0].key);
  const isFiltered = activeCount > 0 || Boolean(filters.search.trim());

  return (
    <FilterBar
      search={{
        value: filters.search,
        onChange: (search) => onFilters({ search }),
        placeholder,
        label: searchLabel,
      }}
      activeCount={activeCount}
      onClear={onClear}
      summary={
        <span role="status">{isFiltered ? `${shown.toLocaleString("en-IN")} of ${plural(total, noun)}` : ""}</span>
      }
      actions={
        <>
          <InfoTip label="Who may do what here" className="h-9 w-9 sm:h-6 sm:w-6">
            {whoMay}
          </InfoTip>
          <PmExportButton {...exportFile} disabled={!shown} />
        </>
      }
    >
      <Select value={view} onValueChange={(next) => onView(next as View)}>
        <SelectTrigger aria-label="Status" className="gap-2 text-left">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {views.map((entry) => (
            <SelectItem key={entry.key} value={entry.key}>
              {entry.label}
              {counts[entry.key] ? ` (${counts[entry.key]})` : ""}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <OptionFilter
        label="Vendor"
        everything="All vendors"
        value={filters.vendor}
        options={vendors}
        onChange={(vendor) => onFilters({ vendor })}
      />
      <OptionFilter
        label="Purchase order"
        everything="All purchase orders"
        value={filters.po}
        options={purchaseOrders}
        onChange={(po) => onFilters({ po })}
      />

      <FilterDates
        what={dateLabel}
        from={filters.from}
        to={filters.to}
        onFrom={(from) => onFilters({ from })}
        onTo={(to) => onFilters({ to })}
      />

      <Select value={sort} onValueChange={(next) => onSort(next as DocumentSort)}>
        <SelectTrigger aria-label="Sort by" className="gap-2 text-left">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {DOCUMENT_SORTS.map((option) => (
            <SelectItem key={option.key} value={option.key}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </FilterBar>
  );
}
