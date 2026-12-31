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
import { Archive, ArchiveRestore, Loader2, Upload } from "lucide-react";
import { useBG, type Row } from "@/components/bank-guarantee/bg-kit";
import BGRecords, {
  documentTypeWords,
} from "@/components/bank-guarantee/bg-records";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { BG_COLLECTIONS, type BankGuarantee } from "@/lib/bank-guarantee";
import {
  missingBGDocumentTypes,
  uploadBGDocument,
} from "@/lib/bank-guarantee-documents";
import { db } from "@/lib/firebase";

type Paper = Row & { documentType?: string; status?: string };

/** The documents on a guarantee or a request, and adding to them. Neither named: nothing is read. */
export function useBGDocuments({
  requestId,
  bgId,
}: {
  requestId?: string;
  bgId?: string;
}) {
  const { toast } = useToast();
  const { actor, may, organizationId } = useBG();
  // Kept by record, so an answer that arrives late is not taken for the one open now.
  const [found, setFound] = useState<Record<string, Paper[]>>({});
  const [adding, setAdding] = useState("");
  const everyone = actor.role === "Super Admin";
  const field = bgId ? "bgId" : "requestId";
  const value = bgId || requestId || "";

  const load = useCallback(
    () =>
      value
        ? getDocs(
            query(
              collection(db, BG_COLLECTIONS.documents),
              where(field, "==", value),
            ),
          )
            .then((snapshot) =>
              snapshot.docs
                .map((entry) => ({ ...entry.data(), id: entry.id }) as Paper)
                .filter(
                  (row) => everyone || row.organizationId === organizationId,
                ),
            )
            .catch((): Paper[] => {
              toast({
                title: "Documents could not be loaded",
                variant: "destructive",
              });
              return [];
            })
            .then((rows) => setFound((now) => ({ ...now, [value]: rows })))
        : Promise.resolve(),
    [everyone, field, organizationId, toast, value],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const add = async (files: File[], documentType: string) => {
    if (!files.length) return false;
    setAdding(documentType);
    try {
      for (const file of files)
        await uploadBGDocument({
          organizationId,
          requestId,
          bgId,
          documentType,
          file,
          uploadedBy: actor.userId,
          uploadedByName: actor.userName,
        });
      toast({
        title:
          files.length === 1
            ? "Document added"
            : `${files.length} documents added`,
        description: documentType,
      });
      await load();
      return true;
    } catch (error) {
      toast({
        title: "The document was not added",
        description: error instanceof Error ? error.message : "Try again.",
        variant: "destructive",
      });
      return false;
    } finally {
      setAdding("");
    }
  };
  const all = found[value];
  return {
    /** Null until they are read. */
    rows: all?.filter((row) => row.status !== "ARCHIVED") ?? null,
    archived: all?.filter((row) => row.status === "ARCHIVED") ?? [],
    load,
    add,
    /** The type being added now, or "". */
    adding,
    mayAdd:
      may("Upload", "Document Management") ||
      (!bgId && may("Add", "BG Requests")),
  };
}

/** Adds files as one type of document: the type is known, so only the files are asked for. */
function AddFile({
  papers,
  type,
}: {
  papers: ReturnType<typeof useBGDocuments>;
  type: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        multiple
        className="hidden"
        aria-label={`Choose files for ${type}`}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          void papers.add(files, type);
        }}
      />
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="shrink-0"
        aria-label={`Add file: ${type}`}
        disabled={Boolean(papers.adding)}
        onClick={() => input.current?.click()}
      >
        {papers.adding === type ? (
          <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
        ) : (
          <Upload className="mr-1.5 h-3.5 w-3.5" />
        )}
        Add File
      </Button>
    </>
  );
}

/** What a step asks for, each with its own Add File: in the dialog that ends the step. */
export function BGStepDocuments({
  papers,
  types,
  missing,
  note,
}: {
  papers: ReturnType<typeof useBGDocuments>;
  types: string[];
  missing: string[];
  /** What a missing one means for the step. */
  note: string;
}) {
  return (
    <section className="col-span-full space-y-2" aria-label="Documents">
      <h3 className="text-sm font-medium">Documents</h3>
      <ul className="divide-y rounded-md border">
        {types.map((type) => (
          <li
            key={type}
            className="flex min-h-12 items-center justify-between gap-3 px-3 py-2"
          >
            <span className="min-w-0 break-words text-sm">{type}</span>
            {papers.rows === null ? (
              <span className="shrink-0 text-xs text-muted-foreground">
                Checking…
              </span>
            ) : !missing.includes(type) ? (
              <StatusBadge tone="success">Added</StatusBadge>
            ) : papers.mayAdd ? (
              <AddFile papers={papers} type={type} />
            ) : (
              <StatusBadge tone="warning">Needed</StatusBadge>
            )}
          </li>
        ))}
      </ul>
      {papers.rows !== null && missing.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {note}
          {!papers.mayAdd && " You do not have the right to add documents."}
        </p>
      )}
    </section>
  );
}

export default function BGDocumentPanel({
  requestId,
  bg,
  needed,
}: {
  requestId?: string;
  bg?: BankGuarantee | null;
  /** What the steps under way ask for: `step` ends the words "Needed …". */
  needed: ReadonlyArray<{ step: string; types: string[] }>;
}) {
  const { actor, may } = useBG();
  const papers = useBGDocuments({ requestId, bgId: bg?.id });
  const [archiving, setArchiving] = useState<Row | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const mayArchive = may("Archive", "Document Management");
  const missing = papers.rows
    ? missingBGDocumentTypes(
        [...new Set(needed.flatMap((entry) => entry.types))],
        papers.rows,
      )
    : [];
  const mark = async (row: Row, status: "ACTIVE" | "ARCHIVED") => {
    await updateDoc(doc(db, BG_COLLECTIONS.documents, row.id), {
      status,
      archivedBy: actor.userId,
      archivedByName: actor.userName,
      archivedAt: new Date(),
    });
    await papers.load();
  };

  return (
    <>
      <BGRecords
        kind="documents"
        bg={bg}
        requestId={requestId}
        rows={
          papers.rows && showArchived
            ? [...papers.rows, ...papers.archived]
            : papers.rows
        }
        onChanged={papers.load}
        documentType={missing[0]}
        needed={missing.map((type) => ({
          id: `needed-${type}`,
          documentType: type,
          neededFor: [
            ...new Set(
              needed
                .filter((entry) => entry.types.includes(type))
                .map((entry) => entry.step),
            ),
          ].join(" and "),
        }))}
        rowActions={
          mayArchive || (papers.mayAdd && missing.length > 0)
            ? (row) =>
                row.neededFor ? (
                  papers.mayAdd && (
                    <AddFile papers={papers} type={String(row.documentType)} />
                  )
                ) : !mayArchive ? null : row.status === "ARCHIVED" ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void mark(row, "ACTIVE")}
                  >
                    <ArchiveRestore className="mr-1.5 h-3.5 w-3.5" />
                    Bring Back
                  </Button>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setArchiving(row)}
                  >
                    <Archive className="mr-1.5 h-3.5 w-3.5" />
                    Archive
                  </Button>
                )
            : undefined
        }
        footer={
          papers.archived.length > 0 ? (
            <button
              type="button"
              className="font-medium text-indigo-700 hover:underline"
              onClick={() => setShowArchived((now) => !now)}
            >
              {showArchived ? "Hide" : "Show"} archived (
              {papers.archived.length})
            </button>
          ) : undefined
        }
      />
      <ConfirmDialog
        open={Boolean(archiving)}
        onOpenChange={(open) => !open && setArchiving(null)}
        title="Archive this document?"
        description={`${archiving?.fileName || documentTypeWords(archiving?.documentType)} leaves this list and no longer counts as added. The file itself is kept.`}
        confirmLabel="Archive"
        onConfirm={async () => {
          if (archiving) await mark(archiving, "ARCHIVED");
        }}
      />
    </>
  );
}
