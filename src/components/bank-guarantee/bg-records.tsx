"use client";

/** One kind of record on one guarantee: the list, adding one, and correcting one. Used by the tabs of the BG's own page. */

import { useState, type ReactNode } from "react";
import { Pencil, Plus } from "lucide-react";
import { crudFields, recordKinds } from "@/components/bank-guarantee/bg-crud";
import { BGStepDecision } from "@/components/bank-guarantee/bg-decisions";
import {
  BG_LIST,
  BG_PINNED,
  BGStatus,
  DateText,
  FormField,
  useBG,
  type Row,
} from "@/components/bank-guarantee/bg-kit";
import { DataList, type ListColumn } from "@/components/shared/data-list";
import { FormDialog } from "@/components/shared/form-dialog";
import { StatusBadge } from "@/components/shared/status-badge";
import { TableCard } from "@/components/shared/table-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { CrudFieldConfig } from "@/components/vehicle-management/generic-crud-page";
import { useToast } from "@/hooks/use-toast";
import {
  bgLabel,
  bgToday,
  formatBgCurrency,
  formatBgDate,
  isClosedBg,
  toBgDateInput,
  type BankGuarantee,
} from "@/lib/bank-guarantee";
import { uploadBGFile } from "@/lib/bank-guarantee-documents";
import {
  BG_RECORDS,
  saveBGRecord,
  type BGRecordKind,
} from "@/lib/bank-guarantee-records";

const MOST_MB = 10;
type Values = Record<string, string>;

export const FileLink = ({
  href,
  children = "Open",
}: {
  href: unknown;
  children?: ReactNode;
}) =>
  href ? (
    <a
      className="font-medium text-indigo-700 hover:underline"
      href={String(href)}
      target="_blank"
      rel="noreferrer"
    >
      {children}
    </a>
  ) : (
    <>{children === "Open" ? "-" : children}</>
  );
const words = (value: unknown) => (value ? String(value) : "-");
/** Older records keep a code ("BG_COPY"); newer ones the words from the settings. */
export const documentTypeWords = (value: unknown) =>
  /^[A-Z_]+$/.test(String(value)) ? bgLabel(value) : words(value);

const LISTS: Record<
  BGRecordKind,
  {
    title: string;
    noun: string;
    empty: string;
    columns: (currency: string) => ListColumn<Row>[];
  }
> = {
  movement: {
    title: "Movements of the original",
    noun: "movement",
    empty: "No movement recorded yet.",
    columns: () => [
      { header: "Movement", mobile: "title", cell: (row) => bgLabel(row.movementType) },
      { header: "Date", cell: (row) => <DateText date={row.dispatchDate} /> },
      { header: "From", cell: (row) => words(row.fromLocation) },
      { header: "To", cell: (row) => words(row.toLocation) },
      { header: "Tracking", cell: (row) => words(row.trackingNumber) },
      { header: "Now with", cell: (row) => words(row.currentCustodian) },
      { header: "File", cell: (row) => <FileLink href={row.documentUrl} /> },
    ],
  },
  acknowledgements: {
    title: "Acknowledgements of the beneficiary",
    noun: "acknowledgement",
    empty: "No acknowledgement recorded yet.",
    columns: () => [
      { header: "Number", mobile: "title", cell: (row) => words(row.acknowledgementNumber) },
      { header: "Dispatched", cell: (row) => <DateText date={row.dispatchDate} /> },
      { header: "Delivered", cell: (row) => <DateText date={row.deliveryDate} /> },
      { header: "Received by", cell: (row) => words(row.receivedBy) },
      { header: "File", cell: (row) => <FileLink href={row.supportingDocument} /> },
      { header: "Status", mobile: "aside", cell: (row) => <BGStatus status={row.status} /> },
    ],
  },
  amendments: {
    title: "Amendments",
    noun: "amendment",
    empty: "No amendment recorded yet.",
    columns: (currency) => [
      { header: "Number", mobile: "title", cell: (row) => words(row.amendmentNumber) },
      { header: "Type", cell: (row) => bgLabel(row.amendmentType) },
      { header: "Existing", cell: (row) => words(row.existingValue) },
      { header: "New value", cell: (row) => words(row.proposedValue) },
      { header: "Commission", align: "right", cell: (row) => <Money value={row.commission} currency={currency} /> },
      { header: "Reason", cell: (row) => words(row.reason) },
      { header: "File", cell: (row) => <FileLink href={row.documentUrl} /> },
      { header: "Status", mobile: "aside", cell: (row) => <BGStatus status={row.status} /> },
    ],
  },
  documents: {
    title: "Documents",
    noun: "document",
    empty: "No documents yet.",
    columns: () => [
      { header: "Document", mobile: "title", cell: (row) => documentTypeWords(row.documentType) },
      {
        header: "Status",
        mobile: "aside",
        cell: (row) =>
          row.neededFor ? (
            <StatusBadge tone="warning">Needed {String(row.neededFor)}</StatusBadge>
          ) : row.status === "ARCHIVED" ? (
            <StatusBadge tone="neutral">Archived</StatusBadge>
          ) : (
            <StatusBadge tone="success">Added</StatusBadge>
          ),
      },
      {
        header: "File",
        cell: (row) => (
          <FileLink href={row.fileUrl || row.documentUrl}>
            {String(row.fileName || "Open")}
          </FileLink>
        ),
      },
      { header: "Reference", cell: (row) => words(row.referenceNumber) },
      { header: "Document date", cell: (row) => <DateText date={row.documentDate} /> },
      { header: "Version", className: "hidden 2xl:table-cell", cell: (row) => words(row.version) },
      { header: "Added by", className: "sm:whitespace-nowrap", cell: (row) => words(row.uploadedByName || row.updatedByName) },
      { header: "Added on", cell: (row) => <DateText date={row.uploadedAt || row.createdAt} /> },
    ],
  },
  commissions: {
    title: "Charges",
    noun: "charge",
    empty: "No charge recorded yet.",
    columns: (currency) => [
      { header: "Type", mobile: "title", cell: (row) => bgLabel(row.commissionType) },
      { header: "From", cell: (row) => <DateText date={row.calculationFromDate} /> },
      { header: "To", cell: (row) => <DateText date={row.calculationToDate} /> },
      { header: "Our figure", align: "right", cell: (row) => <Money value={row.calculatedCommission} currency={currency} /> },
      { header: "Charged", align: "right", cell: (row) => <Money value={row.bankChargedCommission} currency={currency} /> },
      { header: "GST", align: "right", cell: (row) => <Money value={row.gstAmount} currency={currency} /> },
      { header: "Difference", align: "right", cell: (row) => <Money value={row.differenceAmount} currency={currency} /> },
      { header: "Status", mobile: "aside", cell: (row) => <BGStatus status={row.reconciliationStatus} /> },
    ],
  },
};
const Money = ({ value, currency }: { value: unknown; currency: string }) => (
  <span className="whitespace-nowrap tabular-nums">
    {formatBgCurrency(Number(value || 0), currency)}
  </span>
);

/** What the guarantee says today of the thing an amendment changes. */
function valueNow(bg: BankGuarantee, type: string) {
  switch (type) {
    case "AMOUNT_INCREASE":
    case "AMOUNT_REDUCTION":
      return String(bg.currentAmount || "");
    case "VALIDITY_EXTENSION":
      return formatBgDate(bg.currentExpiryDate);
    case "CLAIM_PERIOD_CHANGE":
      return formatBgDate(bg.currentClaimExpiryDate);
    case "BENEFICIARY_NAME_CHANGE":
      return bg.beneficiaryName;
    case "CONTRACT_REFERENCE_CHANGE":
      return bg.contractReference || "";
    case "PURPOSE_CHANGE":
      return bgLabel(bg.purpose);
    case "BANK_CHANGE":
      return bg.bankName;
    case "CURRENCY_CHANGE":
      return bg.currency;
    default:
      return "";
  }
}
function firstValues(
  kind: BGRecordKind,
  fields: CrudFieldConfig[],
  bg: BankGuarantee | null | undefined,
  documentType: string,
  current: Row | null,
): Values {
  const known: Values =
    kind === "movement"
      ? { fromLocation: bg?.currentCustodian || "", dispatchDate: bgToday() }
      : kind === "commissions"
        ? { bgAmount: String(bg?.currentAmount || "") }
        : kind === "documents"
          ? { documentType }
          : {};
  const start: Values = {};
  for (const field of fields) {
    const stored = current?.[field.key];
    start[field.key] = current
      ? field.type === "date"
        ? toBgDateInput(stored)
        : String(stored ?? "")
      : known[field.key] ||
        field.defaultValue ||
        // A choice that must be made starts on the first; any other starts empty.
        (field.type === "select" && field.required
          ? field.options?.[0]?.value
          : "") ||
        "";
  }
  if (!current && bg && kind === "amendments" && "existingValue" in start)
    start.existingValue = valueNow(bg, start.amendmentType);
  return start;
}

export default function BGRecords({
  kind,
  bg,
  requestId,
  rows,
  onChanged,
  documentType = "",
  needed = [],
  footer,
  rowActions,
}: {
  kind: BGRecordKind;
  bg?: BankGuarantee | null;
  /** Documents of a request that is not a BG yet. */
  requestId?: string;
  /** Null until they are read. */
  rows: Row[] | null;
  onChanged: () => unknown;
  /** The type a new document starts on. */
  documentType?: string;
  /** Documents not there yet, each with `neededFor`: listed first, with nothing to edit. */
  needed?: Row[];
  footer?: ReactNode;
  rowActions?: (row: Row) => ReactNode;
}) {
  const { toast } = useToast();
  const { actor, may, settings } = useBG();
  const [editing, setEditing] = useState<{ row: Row | null } | null>(null);
  const [values, setValues] = useState<Values>({});
  const [files, setFiles] = useState<Record<string, File | null>>({});
  const [saving, setSaving] = useState(false);
  const about = BG_RECORDS[kind];
  const list = LISTS[kind];
  const mayAdd =
    may(about.add, about.resource) ||
    (kind === "documents" && !bg && may("Add", "BG Requests"));
  const mayEdit = may(about.edit, about.resource);
  // Amending changes the BG's terms; the rest may still be recorded once it is closed.
  const shut = kind === "amendments" && Boolean(bg && isClosedBg(bg));
  const fields = crudFields(kind, settings.fields, recordKinds(kind, settings)).filter(
    (field) => field.key !== "bgId",
  );

  const open = (row: Row | null) => {
    setValues(firstValues(kind, fields, bg, documentType, row));
    setFiles({});
    setEditing({ row });
  };
  const change = (key: string, value: string) =>
    setValues((now) => {
      const next = { ...now, [key]: value };
      // The original is where it was sent, and an amendment starts from what the BG says, until somebody writes otherwise.
      if (
        kind === "movement" &&
        key === "toLocation" &&
        (!now.currentCustodian || now.currentCustodian === now.toLocation)
      )
        next.currentCustodian = value;
      if (
        kind === "amendments" &&
        key === "amendmentType" &&
        bg &&
        "existingValue" in now &&
        (!now.existingValue ||
          now.existingValue === valueNow(bg, now.amendmentType))
      )
        next.existingValue = valueNow(bg, value);
      return next;
    });
  const save = async () => {
    const row = editing?.row ?? null;
    const chosen = Object.entries(files).filter(
      (entry): entry is [string, File] => Boolean(entry[1]),
    );
    const typed = Object.fromEntries(
      fields.map((field) => {
        const text = (values[field.key] ?? "").trim();
        if (field.type === "number")
          return [field.key, text === "" ? "" : Number(text)];
        // The file itself goes up once the rest is in order.
        if (field.type === "file" && files[field.key])
          return [field.key, text || files[field.key]!.name];
        return [field.key, text];
      }),
    );
    setSaving(true);
    try {
      const large = chosen.find(([, file]) => file.size > MOST_MB * 1024 * 1024);
      if (large)
        throw new Error(`${large[1].name} is larger than ${MOST_MB} MB.`);
      const { amended } = await saveBGRecord(
        kind,
        {
          bg,
          requestId,
          values: typed,
          current: row,
          others: rows ?? [],
          upload: chosen.length
            ? async () => {
                const sent: Record<string, unknown> = {};
                for (const [key, file] of chosen) {
                  const { fileUrl, storagePath } = await uploadBGFile(
                    bg?.organizationId || actor.organizationId,
                    bg?.id || requestId || "unlinked",
                    kind === "documents" ? String(typed.documentType) : kind,
                    file,
                  );
                  sent[key] = fileUrl;
                  if (kind === "documents")
                    Object.assign(sent, {
                      fileUrl,
                      storagePath,
                      fileName: file.name,
                      mimeType: file.type || "application/octet-stream",
                      fileSize: file.size,
                    });
                }
                return sent;
              }
            : undefined,
        },
        { actor, settings, mayApprove: may("Approve", "Extension & Amendment") },
      );
      toast({
        title: amended
          ? "The BG has been amended"
          : `${about.one} ${row ? "changed" : "added"}`,
      });
      setEditing(null);
      await onChanged();
    } catch (error) {
      toast({
        title: `The ${about.one.toLowerCase()} was not saved`,
        description: error instanceof Error ? error.message : "Try again.",
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  const acts = mayEdit || rowActions || kind === "amendments";
  const columns: ListColumn<Row>[] = [
    ...list.columns(bg?.currency || "INR").map((column) => ({
      ...column,
      // One still needed has a name and a status, and nothing else to show.
      cell: (row: Row) =>
        row.neededFor && !["title", "aside"].includes(column.mobile ?? "")
          ? null
          : column.cell(row),
    })),
    ...(acts
      ? [
          {
            header: "Action",
            align: "right" as const,
            className: BG_PINNED,
            mobile: "footer" as const,
            cell: (row: Row) => (
              <span className="inline-flex flex-wrap items-center justify-end gap-1.5 sm:flex-nowrap">
                {kind === "amendments" && (
                  <BGStepDecision
                    kind="amendments"
                    row={row}
                    onDone={() => void onChanged()}
                  />
                )}
                {mayEdit && !row.neededFor && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={Boolean(row.appliedAt)}
                    title={
                      row.appliedAt
                        ? "It has already changed the BG. Record a new one instead."
                        : undefined
                    }
                    onClick={() => open(row)}
                  >
                    <Pencil className="mr-1.5 h-3.5 w-3.5" />
                    Edit
                  </Button>
                )}
                {rowActions?.(row)}
              </span>
            ),
          },
        ]
      : []),
  ];

  return (
    <>
      <TableCard
        className={BG_LIST}
        title={list.title}
        count={rows?.length ?? 0}
        noun={list.noun}
        scroll="natural"
        actions={
          mayAdd ? (
            <Button
              type="button"
              size="sm"
              disabled={shut}
              onClick={() => open(null)}
            >
              <Plus className="mr-1.5 h-4 w-4" />
              Add {about.one}
            </Button>
          ) : undefined
        }
        footer={
          shut && mayAdd ? "This BG is closed, so it cannot be amended." : footer
        }
      >
        {rows === null ? (
          <p className="p-5 text-sm text-muted-foreground">Loading…</p>
        ) : (
          <DataList
            frameless
            dense
            rows={[...needed, ...rows]}
            columns={columns}
            rowClassName={(row) =>
              row.neededFor
                ? "[&_[data-slot=data-list-details]]:hidden"
                : undefined
            }
            empty={
              <p className="p-5 text-sm text-muted-foreground">{list.empty}</p>
            }
          />
        )}
      </TableCard>
      <FormDialog
        open={editing !== null}
        onOpenChange={(next) => !next && !saving && setEditing(null)}
        size="lg"
        title={`${editing?.row ? "Edit" : "Add"} ${about.one}`}
        submitting={saving}
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {fields.map((field) => (
            <RecordField
              key={field.key}
              id={`bg-${kind}-${field.key}`}
              field={field}
              value={values[field.key] ?? ""}
              onChange={(value) => change(field.key, value)}
              onFile={(file) =>
                setFiles((now) => ({ ...now, [field.key]: file }))
              }
            />
          ))}
        </div>
      </FormDialog>
    </>
  );
}

function RecordField({
  id,
  field,
  value,
  onChange,
  onFile,
}: {
  id: string;
  field: CrudFieldConfig;
  value: string;
  onChange: (value: string) => void;
  onFile: (file: File | null) => void;
}) {
  const options = field.options ?? [];
  return (
    <FormField
      id={id}
      label={field.label}
      required={field.required}
      tip={field.helperText}
      wide={field.type === "textarea"}
    >
      {field.type === "select" ? (
        <Select
          value={value || (field.required ? "" : "none")}
          onValueChange={(next) => onChange(next === "none" ? "" : next)}
        >
          <SelectTrigger
            id={id}
            aria-required={field.required}
            className="text-left [&>span]:truncate"
          >
            <SelectValue placeholder="Choose" />
          </SelectTrigger>
          <SelectContent>
            {!field.required && <SelectItem value="none">Not given</SelectItem>}
            {/* What is stored stays in the list, though it has since left the settings. */}
            {value && !options.some((option) => option.value === value) && (
              <SelectItem value={value}>{documentTypeWords(value)}</SelectItem>
            )}
            {options.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : field.type === "textarea" ? (
        <Textarea
          id={id}
          aria-required={field.required}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : field.type === "file" ? (
        <>
          <Input
            id={id}
            type="file"
            aria-required={field.required}
            onChange={(event) => onFile(event.target.files?.[0] ?? null)}
          />
          {value && (
            <p className="text-[11px] text-muted-foreground">
              <FileLink href={value}>Open the file there now</FileLink>
            </p>
          )}
        </>
      ) : (
        <Input
          id={id}
          type={field.type}
          min={field.type === "number" ? (field.min ?? 0) : undefined}
          step={field.type === "number" ? (field.step ?? "any") : undefined}
          inputMode={field.type === "number" ? "decimal" : undefined}
          aria-required={field.required}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </FormField>
  );
}
