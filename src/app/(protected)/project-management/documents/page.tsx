"use client";

/**
 * The project's document library: certificates, inspection reports, dispatch papers, approvals and any
 * other file worth keeping with the project. A category is the folder a file is kept in, and may link
 * it to the BOQ item or the indent it belongs to. Drawings with their revisions are on the Master
 * Drawing List; a drawing kept here is a plain file, and says so when it is opened.
 */

import { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  BadgeCheck,
  ClipboardCheck,
  Files,
  FileText,
  FolderOpen,
  PenTool,
  Stamp,
  Truck,
  Upload,
  type LucideIcon,
} from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { setPageQuery, useDocumentLibrary, useLoaded } from "@/components/project-management/mdl-data";
import { MdlDocumentDialog, type LinkKind } from "@/components/project-management/mdl-document-dialog";
import { MdlDocumentList, newDocumentList } from "@/components/project-management/mdl-document-list";
import { MdlFileDialog } from "@/components/project-management/mdl-file-preview";
import { DrawingScreen, ListSkeleton } from "@/components/project-management/mdl-screen";
import { PmAccessDenied, PmLoadError, PmSelectProject } from "@/components/project-management/pm-page-states";
import { PmEmptyState } from "@/components/project-management/pm-shell";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import { useActivityLogger } from "@/hooks/useActivityLogger";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useToast } from "@/hooks/use-toast";
import { ACTIVITY_MODULES } from "@/lib/activity-modules";
import { localToday } from "@/lib/mdl-drawing-items";
import {
  DOCUMENT_CATEGORIES,
  DOCUMENT_PERMISSION_RESOURCE,
  type DocumentCategory,
  type ProjectManagementDocument,
} from "@/lib/project-management-documents";
import { nameKey } from "@/lib/project-management-mdl-documents";
import { saveFailure } from "@/lib/project-management-mdl-files";
import { deleteProjectDocument, loadBoqTargets, loadIndentTargets } from "@/lib/project-management-mdl-service";

const ALL = "all";
const ALL_DOCUMENTS = "All Documents";

const CATEGORY_ICON: Record<DocumentCategory, LucideIcon> = {
  Drawing: PenTool,
  "QC Certificate": BadgeCheck,
  "Inspection Report": ClipboardCheck,
  "Dispatch Document": Truck,
  Approval: Stamp,
  Other: FileText,
};

const LOADING = "Loading the project’s documents…";

/** On a drawing, as nothing here knows whether a later revision has replaced it. */
const DRAWING_NOTE =
  "This library does not follow revisions. Before building from this drawing, compare it with the approved copy on the Master Drawing List.";

export default function ProjectDocumentsPage() {
  const searchParams = useSearchParams();
  const { can, isLoading } = useAuthorization();
  const mappingId = searchParams?.get("project") ?? "";
  const category = DOCUMENT_CATEGORIES.find((value) => value === searchParams?.get("category")) ?? null;
  const canView = can("View", DOCUMENT_PERMISSION_RESOURCE);

  if (mappingId && canView && !isLoading) {
    // Another project has other documents: its list and its dialogs start afresh.
    return <Library key={mappingId} mappingId={mappingId} category={category} />;
  }
  return (
    <DrawingScreen screen="documents" mappingId={mappingId} title="Documents" icon={FolderOpen}>
      {isLoading ? (
        <ListSkeleton label={LOADING} />
      ) : canView ? (
        <PmSelectProject what="see its documents" />
      ) : (
        <PmAccessDenied what="view the project’s documents" />
      )}
    </DrawingScreen>
  );
}

function Library({ mappingId, category }: { mappingId: string; category: DocumentCategory | null }) {
  const { user } = useAuth();
  const { can } = useAuthorization();
  const { toast } = useToast();
  const { log } = useActivityLogger(ACTIVITY_MODULES.PROJECT_MANAGEMENT);
  const canAdd = can("Add", DOCUMENT_PERMISSION_RESOURCE);
  const today = localToday();
  const { data, error, isFetching, reload, putDocuments, dropDocument } = useDocumentLibrary(mappingId, true);

  const [list, setList] = useState(newDocumentList);
  const [isUploading, setIsUploading] = useState(false);
  const [opened, setOpened] = useState<ProjectManagementDocument | null>(null);
  const [deleting, setDeleting] = useState<ProjectManagementDocument | null>(null);

  // The BOQ and the indents are read when somebody links a document, and once for all of them.
  const [wanted, setWanted] = useState<ReadonlySet<LinkKind>>(new Set());
  const projectId = data?.project.globalProjectId ?? "";
  const boqItems = useLoaded(projectId, wanted.has("BOQ Item"), loadBoqTargets);
  const indents = useLoaded(projectId, wanted.has("Indent"), loadIndentTargets);

  const { inView, counts, names } = useMemo(() => {
    const documents = data?.documents ?? [];
    const byCategory = new Map<string, number>();
    for (const entry of documents) byCategory.set(entry.category, (byCategory.get(entry.category) ?? 0) + 1);
    return {
      inView: category ? documents.filter((entry) => entry.category === category) : documents,
      counts: byCategory,
      names: new Set(documents.map((entry) => nameKey(entry.fileName))),
    };
  }, [data, category]);

  const startUpload = () => {
    // The form can be minimised while somebody looks something up, and holds what they chose.
    if (isUploading) {
      toast({
        title: "An upload is still open",
        description: "Finish or close it first. If you minimised it, it is at the bottom of the screen.",
      });
      return;
    }
    setIsUploading(true);
  };

  const remove = async (entry: ProjectManagementDocument) => {
    try {
      await deleteProjectDocument(entry);
    } catch (failure) {
      console.error("Failed to delete a project document:", failure);
      toast({
        title: "The document was not deleted",
        description: saveFailure(failure, "Check the internet, then try again."),
        variant: "destructive",
      });
      // Keeps the question open for another try.
      throw failure;
    }
    dropDocument(entry.id);
    void log(
      "Delete Document",
      {
        project: data?.project.projectName ?? "",
        category: entry.category,
        fileName: entry.fileName,
        ...(entry.linkedLabel ? { linkedTo: entry.linkedLabel } : {}),
      },
      { recordId: entry.id, recordRef: entry.fileName, projectId: mappingId, actionType: "DELETE" },
    );
    toast({ title: "Document deleted", description: entry.fileName });
  };

  /* ── the page ── */

  const uploadButton = (label: string) =>
    canAdd ? (
      <Button size="sm" disabled={!data} onClick={startUpload}>
        <Upload className="mr-2 h-4 w-4" aria-hidden="true" /> {label}
      </Button>
    ) : undefined;

  const body = () => {
    if (!data) return error ? null : <ListSkeleton label={LOADING} />;
    if (inView.length) {
      return (
        <MdlDocumentList
          // Another category has other columns: its list starts from the top left again.
          key={category ?? ALL}
          category={category}
          documents={inView}
          all={data.documents}
          state={list}
          onStateChange={setList}
          project={data.project}
          today={today}
          userId={user?.id}
          canDelete={can("Delete", DOCUMENT_PERMISSION_RESOURCE)}
          mayOpenItem={can("View", "Project Management.BOQ")}
          onOpen={setOpened}
          onDelete={setDeleting}
        />
      );
    }
    return (
      <section className="rounded-2xl border border-border/60 bg-card shadow-sm">
        {category && data.documents.length ? (
          <PmEmptyState
            icon={CATEGORY_ICON[category]}
            title={`Nothing filed under ${category} yet`}
            description={canAdd ? "Files uploaded to this category are listed here." : "The project has documents in other categories."}
            action={uploadButton("Upload a file")}
          />
        ) : (
          <PmEmptyState
            icon={FolderOpen}
            title="No documents yet"
            description="Keep the project’s QC certificates, inspection reports, dispatch papers and approvals here."
            action={uploadButton("Upload the first file")}
          />
        )}
      </section>
    );
  };

  return (
    <DrawingScreen
      screen="documents"
      mappingId={mappingId}
      title={category ?? ALL_DOCUMENTS}
      icon={category ? CATEGORY_ICON[category] : Files}
      views={[
        { value: ALL, label: ALL_DOCUMENTS, shortLabel: "All", icon: Files, count: data?.documents.length },
        ...DOCUMENT_CATEGORIES.map((value) => ({
          value,
          label: value,
          // "Inspection", "Dispatch"
          shortLabel: value.split(" ")[0],
          icon: CATEGORY_ICON[value],
          count: data ? (counts.get(value) ?? 0) : undefined,
        })),
      ]}
      activeView={category ?? ALL}
      onView={(value) => {
        setPageQuery({ category: value === ALL ? null : value });
        window.scrollTo({ top: 0 });
      }}
      actions={uploadButton("Upload")}
    >
      {error ? (
        <PmLoadError message={`The project’s documents could not be loaded. ${error}`} onRetry={reload} retrying={isFetching} />
      ) : null}
      {body()}

      {isUploading && data ? (
        <MdlDocumentDialog
          project={data.project}
          category={category ?? ""}
          names={names}
          targets={{ "BOQ Item": boqItems, Indent: indents }}
          onNeedTargets={(kind) => setWanted((current) => (current.has(kind) ? current : new Set([...current, kind])))}
          onAdded={(added) => {
            putDocuments(added);
            setIsUploading(false);
          }}
          onClose={() => setIsUploading(false)}
        />
      ) : null}
      {deleting ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setDeleting(null)}
          title="Delete this document?"
          description={
            <span className="[overflow-wrap:anywhere]">
              “{deleting.fileName}” goes for good, with its file.
              {deleting.linkedLabel ? ` It will no longer be listed with ${deleting.linkedLabel}.` : ""}
            </span>
          }
          confirmLabel="Delete"
          destructive
          onConfirm={() => remove(deleting)}
        />
      ) : null}
      <MdlFileDialog
        file={
          opened
            ? {
                url: opened.fileUrl,
                path: opened.storagePath,
                name: opened.fileName,
                caption: [opened.category, opened.linkedLabel].filter(Boolean).join(" · "),
                note: opened.category === "Drawing" ? DRAWING_NOTE : undefined,
              }
            : null
        }
        onClose={() => setOpened(null)}
      />
    </DrawingScreen>
  );
}
