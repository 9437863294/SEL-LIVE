"use client";

/**
 * Chooses who is asked to quote. The ones chosen stay in view above the list, because each is
 * usually found with a search of its own.
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import { Mail, MailX, Users, X } from "lucide-react";
import { FieldError } from "@/components/indent/form-field";
import { FILTER_SELECT } from "@/components/indent/table-parts";
import { PmEmptyState } from "@/components/project-management/pm-shell";
import { usePaging } from "@/components/project-management/use-paging";
import { FilterBar } from "@/components/shared/filter-bar";
import { InfoTip } from "@/components/shared/info-tip";
import { Pager } from "@/components/shared/pager";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { filterVendors, type RfqVendor } from "@/lib/project-management-rfq-form";

const VENDORS_PER_PAGE = 24;
/** A Radix Select cannot hold an empty value. */
const EVERY_CATEGORY = "every-category";

export function VendorPicker({
  headingId,
  vendors,
  chosen,
  onChoose,
  error,
  disabled,
}: {
  headingId: string;
  /** Active vendors, by name. */
  vendors: readonly RfqVendor[];
  chosen: ReadonlySet<string>;
  onChoose: (vendorId: string, isChosen: boolean) => void;
  error: string;
  disabled: boolean;
}) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const categories = useMemo(
    () => [...new Set(vendors.map((vendor) => vendor.category).filter(Boolean))].sort(),
    [vendors],
  );
  const shown = useMemo(() => filterVendors(vendors, { search, category }), [vendors, search, category]);
  const picked = vendors.filter((vendor) => chosen.has(vendor.id));
  const paging = usePaging(shown, VENDORS_PER_PAGE);
  const toFirstPage = () => paging.pager.onPage(1);

  const clearFilters = () => {
    setSearch("");
    setCategory("");
    toFirstPage();
  };

  return (
    <section
      aria-labelledby={headingId}
      className="space-y-3 rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="flex items-center gap-1.5">
          <h2 id={headingId} tabIndex={-1} className="scroll-mt-24 text-base font-semibold focus:outline-none">
            Vendors
          </h2>
          <InfoTip label="About the vendors">
            Everybody chosen is asked for all the items. A vendor never sees who else was asked. One without an email
            address can be given a printed enquiry.
          </InfoTip>
        </div>
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {picked.length ? `${picked.length} vendor${picked.length === 1 ? "" : "s"} chosen` : "None chosen"}
        </p>
      </div>

      {error ? <FieldError>{error}</FieldError> : null}

      {picked.length ? (
        <ul className="flex flex-wrap gap-2" aria-label="Chosen vendors">
          {picked.map((vendor) => (
            <li key={vendor.id} className="min-w-0 max-w-full">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9 max-w-full gap-1.5 rounded-full px-3 sm:h-8"
                disabled={disabled}
                aria-label={`Remove ${vendor.vendorName}`}
                title={`Remove ${vendor.vendorName}`}
                onClick={() => onChoose(vendor.id, false)}
              >
                <span className="min-w-0 truncate">{vendor.vendorName}</span>
                <X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}

      {!vendors.length ? (
        <PmEmptyState
          icon={Users}
          title="No active vendors yet"
          description="Vendors are kept in Vendor Management. Add the ones you buy from, then come back."
          action={
            <Button asChild variant="outline" size="sm">
              <Link href="/vendor-management/vendors">Open Vendor Management</Link>
            </Button>
          }
        />
      ) : (
        <>
          <FilterBar
            search={{
              value: search,
              onChange: (value) => {
                setSearch(value);
                toFirstPage();
              },
              placeholder: "Vendor, contact, email…",
              label: "Search the vendors by name, category, contact or email",
            }}
            activeCount={category ? 1 : 0}
            onClear={clearFilters}
            summary={`${shown.length} of ${vendors.length} vendors`}
          >
            {categories.length > 1 ? (
              <Select
                value={category || EVERY_CATEGORY}
                onValueChange={(value) => {
                  setCategory(value === EVERY_CATEGORY ? "" : value);
                  toFirstPage();
                }}
              >
                <SelectTrigger aria-label="Category" className={FILTER_SELECT}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={EVERY_CATEGORY}>Every category</SelectItem>
                  {categories.map((name) => (
                    <SelectItem key={name} value={name}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
          </FilterBar>

          {shown.length ? (
            <>
              <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {paging.rows.map((vendor) => (
                  <li key={vendor.id} className="min-w-0">
                    <label className="flex h-full min-h-11 cursor-pointer items-start gap-2.5 rounded-lg border border-border/60 p-2.5 hover:bg-muted/30">
                      <Checkbox
                        className="mt-0.5"
                        checked={chosen.has(vendor.id)}
                        disabled={disabled}
                        aria-label={`Ask ${vendor.vendorName}`}
                        onCheckedChange={(checked) => onChoose(vendor.id, checked === true)}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="line-clamp-2 break-words text-sm font-medium" title={vendor.vendorName}>
                          {vendor.vendorName}
                        </span>
                        {vendor.email ? (
                          <span className="mt-0.5 flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
                            <Mail className="h-3 w-3 shrink-0" aria-hidden="true" />
                            <span className="min-w-0 truncate" title={vendor.email}>
                              {vendor.email}
                            </span>
                          </span>
                        ) : (
                          <span className="mt-0.5 flex items-center gap-1 text-xs font-medium text-amber-800">
                            <MailX className="h-3 w-3 shrink-0" aria-hidden="true" />
                            No email address
                          </span>
                        )}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
              {paging.pager.pages > 1 ? <Pager {...paging.pager} onPageSize={undefined} /> : null}
            </>
          ) : (
            <PmEmptyState
              icon={Users}
              title="No vendors match these filters"
              action={
                <Button type="button" variant="outline" size="sm" onClick={clearFilters}>
                  Clear filters
                </Button>
              }
            />
          )}
        </>
      )}
    </section>
  );
}
