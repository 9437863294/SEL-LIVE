"use client";

/** The documents of a request or a guarantee: what is still needed, what is there, and adding more. */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  collection,
  doc,
  getDocs,
  query,
  updateDoc,
  where,
} from "firebase/firestore";
import { Archive, FileText, Loader2, Upload } from "lucide-react";
import { useBG, type Row } from "@/components/bank-guarantee/bg-kit";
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
import { useToast } from "@/hooks/use-toast";
import { BG_COLLECTIONS, bgLabel, formatBgDate } from "@/lib/bank-guarantee";
import {
  missingBGDocumentTypes,
  uploadBGDocument,
} from "@/lib/bank-guarantee-documents";
import { db } from "@/lib/firebase";

export default function BGDocumentPanel({
  requestId,
  bgId,
  needed,
}: {
  requestId?: string;
  bgId?: string;
  /** What the settings ask for at each step still ahead. */
  needed: ReadonlyArray<{ step: string; types: string[] }>;
}) {
  const { toast } = useToast();
  const { actor, may, organizationId, settings } = useBG();
  const input = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [type, setType] = useState("");
  const [working, setWorking] = useState(false);
  const [archiving, setArchiving] = useState<Row | null>(null);
  const [field, value] = bgId ? ["bgId", bgId] : ["requestId", requestId];
  const mayUpload =
    may("Upload", "Document Management") ||
    (!bgId && may("Add", "BG Requests"));
  const mayArchive = may("Archive", "Document Management");

  const load = useCallback(
    () =>
      getDocs(
        query(
          collection(db, BG_COLLECTIONS.documents),
          where(field, "==", value || "-"),
        ),
      )
        .then((snapshot) =>
          setRows(
            snapshot.docs
              .map((entry) => ({ ...entry.data(), id: entry.id }) as Row)
              .filter(
                (row) =>
                  row.organizationId === organizationId &&
                  row.status !== "ARCHIVED",
              ),
          ),
        )
        .catch(() => {
          setRows([]);
          toast({
            title: "Documents could not be loaded",
            variant: "destructive",
          });
        }),
    [field, organizationId, toast, value],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const have = rows ?? [];
  const steps = needed.filter((entry) => entry.types.length);
  const missing = missingBGDocumentTypes(
    [...new Set(steps.flatMap((entry) => entry.types))],
    have as Array<{ documentType?: string; status?: string }>,
  );
  const types = [
    ...new Set([...missing, ...steps.flatMap((s) => s.types), ...settings.documentTypes]),
  ];
  const chosen = type || types[0] || "";

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setWorking(true);
    try {
      for (const file of Array.from(files))
        await uploadBGDocument({
          organizationId,
          requestId,
          bgId,
          documentType: chosen,
          file,
          uploadedBy: actor.userId,
          uploadedByName: actor.userName,
        });
      toast({
        title: files.length === 1 ? "Document added" : `${files.length} documents added`,
        description: chosen,
      });
      setType("");
      await load();
    } catch (error) {
      toast({
        title: "The document was not added",
        description: error instanceof Error ? error.message : "Try again.",
        variant: "destructive",
      });
    } finally {
      setWorking(false);
      if (input.current) input.current.value = "";
    }
  };
  const archive = async () => {
    if (!archiving) return;
    await updateDoc(doc(db, BG_COLLECTIONS.documents, archiving.id), {
      status: "ARCHIVED",
      archivedBy: actor.userId,
      archivedByName: actor.userName,
      archivedAt: new Date(),
    });
    await load();
  };

  return (
    <TableCard
      title="Documents"
      count={have.length}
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
                    {entry}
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
                    tone={missing.includes(entry) ? "warning" : "success"}
                  >
                    {missing.includes(entry) ? "Needed: " : ""}
                    {entry}
                  </StatusBadge>
                ))}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {rows === null ? (
        <p className="p-5 text-sm text-muted-foreground">Loading…</p>
      ) : have.length === 0 ? (
        <p className="p-5 text-sm text-muted-foreground">No documents yet.</p>
      ) : (
        <ul className="divide-y">
          {have.map((row) => (
            <li
              key={row.id}
              className="flex items-center gap-3 px-4 py-2.5 sm:px-5"
            >
              <FileText
                className="h-4 w-4 shrink-0 text-indigo-600"
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1">
                <a
                  className="block truncate text-sm font-medium text-indigo-700 hover:underline"
                  href={String(row.fileUrl || row.documentUrl || "#")}
                  target="_blank"
                  rel="noreferrer"
                >
                  {String(row.fileName || row.documentType || "Document")}
                </a>
                <p className="truncate text-xs text-muted-foreground">
                  {[
                    /^[A-Z_]+$/.test(String(row.documentType))
                      ? bgLabel(row.documentType)
                      : row.documentType,
                    row.uploadedByName || row.updatedByName,
                    formatBgDate(row.uploadedAt || row.createdAt),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              {mayArchive && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Archive ${row.fileName || row.documentType}`}
                  onClick={() => setArchiving(row)}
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
        description="It leaves this list and no longer counts as uploaded. The file itself is kept."
        confirmLabel="Archive"
        onConfirm={archive}
      />
    </TableCard>
  );
}
