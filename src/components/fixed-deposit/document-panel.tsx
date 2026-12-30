"use client";

/** The documents of a deposit: what is still needed, what is there, and adding more. */

import { useRef, useState } from "react";
import { Archive, FileText, Loader2, Upload } from "lucide-react";
import type { Row } from "@/components/bank-guarantee/bg-kit";
import { useFD, useFDAction } from "@/components/fixed-deposit/fd-kit";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { StatusBadge } from "@/components/shared/status-badge";
import { TableCard } from "@/components/shared/table-card";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  fdStatusLabel,
  formatFdDate,
  type FixedDeposit,
} from "@/lib/fixed-deposit";
import {
  archiveFDDocument,
  uploadFDDocument,
} from "@/lib/fixed-deposit-documents";

/** The types a deposit has, those linked on it before documents were kept apart included. */
export const typesOnFd = (fd: FixedDeposit, documents: Row[]) =>
  new Set([
    ...documents.map((row) => String(row.documentType)),
    ...(fd.fdReceiptUrl ? ["FD_RECEIPT"] : []),
    ...(fd.bankAdviceUrl ? ["BANK_DEBIT_ADVICE"] : []),
  ]);

export default function FDDocumentPanel({
  fd,
  documents,
  needed,
  onChange,
}: {
  fd: FixedDeposit;
  documents: Row[];
  /** What the settings ask for at each step still ahead. */
  needed: ReadonlyArray<{ step: string; types: string[] }>;
  onChange: () => void;
}) {
  const { actor, may, settings } = useFD();
  const { run, working } = useFDAction(onChange);
  const input = useRef<HTMLInputElement>(null);
  const [type, setType] = useState("");
  const [archiving, setArchiving] = useState<Row | null>(null);
  const mayUpload =
    may("Upload", "Documents") ||
    may("Edit", "FD Register") ||
    (fd.createdBy === actor.userId && may("Add", "FD Register"));

  const there = typesOnFd(fd, documents);
  const steps = needed.filter((entry) => entry.types.length);
  const missing = [
    ...new Set(steps.flatMap((entry) => entry.types)),
  ].filter((entry) => !there.has(entry));
  const types = [
    ...new Set([
      ...missing,
      ...steps.flatMap((entry) => entry.types),
      ...settings.documentTypes,
    ]),
  ];
  const chosen = type || types[0] || "";
  // Kept on the deposit itself, from before each document had a record of its own.
  const older = [
    ["FD_RECEIPT", fd.fdReceiptUrl],
    ["BANK_DEBIT_ADVICE", fd.bankAdviceUrl],
  ].filter(
    ([kind, url]) => url && !documents.some((row) => row.documentType === kind),
  ) as Array<[string, string]>;

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    const list = Array.from(files);
    await run(
      async () => {
        for (const file of list)
          await uploadFDDocument(fd.id, chosen, file, actor);
      },
      list.length === 1
        ? `${fdStatusLabel(chosen)} added`
        : `${list.length} documents added`,
    );
    setType("");
    if (input.current) input.current.value = "";
  };

  return (
    <TableCard
      title="Documents"
      count={documents.length + older.length}
      noun="document"
      scroll="natural"
      toolbar={
        mayUpload ? (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Select value={chosen} onValueChange={setType}>
              <SelectTrigger
                aria-label="Document type"
                className="text-left sm:w-72 [&>span]:truncate"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {types.map((entry) => (
                  <SelectItem key={entry} value={entry}>
                    {fdStatusLabel(entry)}
                    {missing.includes(entry) ? " (needed)" : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <input
              ref={input}
              type="file"
              multiple
              className="hidden"
              aria-label="Choose files"
              onChange={(event) => void upload(event.target.files)}
            />
            <Button
              type="button"
              variant="outline"
              disabled={working || !chosen}
              onClick={() => input.current?.click()}
            >
              {working ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Upload className="mr-2 h-4 w-4" />
              )}
              Add File
            </Button>
          </div>
        ) : undefined
      }
    >
      {steps.length > 0 && (
        <dl className="space-y-2 border-b px-4 py-3 sm:px-5">
          {steps.map(({ step, types: list }) => (
            <div
              key={step}
              className="flex flex-col gap-1.5 sm:flex-row sm:items-center"
            >
              <dt className="shrink-0 text-xs font-medium text-muted-foreground sm:w-48">
                {step}
              </dt>
              <dd className="flex flex-wrap gap-1.5">
                {list.map((entry) => (
                  <StatusBadge
                    key={entry}
                    tone={there.has(entry) ? "success" : "warning"}
                  >
                    {there.has(entry) ? "" : "Needed: "}
                    {fdStatusLabel(entry)}
                  </StatusBadge>
                ))}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {documents.length + older.length === 0 ? (
        <p className="p-5 text-sm text-muted-foreground">No documents yet.</p>
      ) : (
        <ul className="divide-y">
          {[
            ...documents.map((row) => ({
              id: row.id,
              name: String(row.fileName || fdStatusLabel(row.documentType)),
              url: String(row.fileUrl || "#"),
              about: [
                fdStatusLabel(row.documentType),
                row.uploadedByName,
                formatFdDate(row.uploadedAt),
              ],
              row: row as Row | null,
            })),
            ...older.map(([kind, url]) => ({
              id: kind,
              name: fdStatusLabel(kind),
              url,
              about: ["Added with the FD"],
              row: null,
            })),
          ].map((item) => (
            <li
              key={item.id}
              className="flex items-center gap-3 px-4 py-2.5 sm:px-5"
            >
              <FileText
                className="h-4 w-4 shrink-0 text-indigo-600"
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1">
                <a
                  className="block truncate text-sm font-medium text-indigo-700 hover:underline"
                  href={item.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  {item.name}
                </a>
                <p className="truncate text-xs text-muted-foreground">
                  {item.about.filter(Boolean).join(" · ")}
                </p>
              </div>
              {item.row && may("Archive", "Documents") && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Archive ${item.name}`}
                  onClick={() => setArchiving(item.row)}
                >
                  <Archive className="h-4 w-4" />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={Boolean(archiving)}
        onOpenChange={(open) => !open && setArchiving(null)}
        title="Archive this document?"
        description="It leaves this list and no longer counts as added. The file itself is kept."
        confirmLabel="Archive"
        loading={working}
        onConfirm={async () => {
          if (
            archiving &&
            (await run(
              () => archiveFDDocument(archiving.id, actor),
              "Document archived",
            ))
          )
            setArchiving(null);
        }}
      />
    </TableCard>
  );
}
