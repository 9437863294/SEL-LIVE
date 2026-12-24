"use client";

/**
 * Recording a transmittal, or correcting one nobody has acknowledged yet: who it went to and why, the
 * drawings ticked from the register, each at the revision it is at now, and documents of the library
 * to go with them.
 *
 * The register is read again as it is saved. When a chosen drawing has moved on meanwhile, nothing is
 * stored: the list shows the new revision, and the person decides again.
 */

import { useId, useMemo, useState } from "react";
import { AlertTriangle, FilePlus2, Loader2, Save, Send } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { useDocumentLibrary } from "@/components/project-management/mdl-data";
import type { DrawingItemRow } from "@/components/project-management/mdl-drawing-details";
import { FileFamilyIcon } from "@/components/project-management/mdl-file-preview";
import {
  fieldAria,
  fieldEdge,
  MdlField,
  showField,
  useReturnFocus,
} from "@/components/project-management/mdl-form-kit";
import { number, plural } from "@/components/project-management/mdl-list-parts";
import { MdlPickList, PICK_NAME, type PickColumn, type PickRow } from "@/components/project-management/mdl-pick-list";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import { pmStatusTone } from "@/components/project-management/pm-status-tones";
import { useUnsavedGuard } from "@/components/project-management/use-unsaved-guard";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { InfoTip } from "@/components/shared/info-tip";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useActivityLogger } from "@/hooks/useActivityLogger";
import { useToast } from "@/hooks/use-toast";
import { ACTIVITY_MODULES } from "@/lib/activity-modules";
import { formatMdlDate, type MdlDrawing } from "@/lib/mdl";
import { uploadedOn } from "@/lib/project-management-mdl-documents";
import { saveFailure } from "@/lib/project-management-mdl-files";
import type { DrawingProject } from "@/lib/project-management-mdl-service";
import {
  DrawingsMovedError,
  newTransmittalId,
  saveTransmittal,
  TransmittalChangedError,
} from "@/lib/project-management-mdl-transmittal-service";
import {
  documentLine,
  earlierRecipients,
  lineLabel,
  newTransmittalValues,
  RECIPIENT_TYPES,
  sendableDrawings,
  SENT_VIA,
  TRANSMITTAL_PURPOSES,
  transmittalChanges,
  transmittalProblems,
  transmittalValues,
  transmittalWarnings,
  type DrawingTransmittal,
  type TransmittalDocument,
  type TransmittalDrawing,
  type TransmittalValues,
} from "@/lib/project-management-mdl-transmittals";
import { cn } from "@/lib/utils";

/** What the form is opened on. */
export interface TransmittalTarget {
  /** `null` for a new one. */
  stored: DrawingTransmittal | null;
  /** Drawings a new one starts with, by their id on the register. */
  drawingIds: readonly string[];
}

interface FormProps {
  target: TransmittalTarget;
  project: DrawingProject;
  /** The register, to choose the drawings from. */
  items: readonly DrawingItemRow[];
  /** Newest first: the names written to before are offered again. */
  earlier: readonly DrawingTransmittal[];
  /** The vendors with an order in this project. */
  vendorNames: readonly string[];
  /** Whether the project's document library may be read. */
  mayPickDocuments: boolean;
  /** 'YYYY-MM-DD' on the reader's calendar. */
  today: string;
  onSaved: (transmittal: DrawingTransmittal) => void;
  /** Chosen drawings turned out to have moved on: their records as they are now. */
  onMoved: (records: MdlDrawing[]) => void;
  /** Somebody else changed the transmittal meanwhile: it has to be read again. */
  onStale: () => void;
  onClose: () => void;
}

type Fields = Omit<TransmittalValues, "drawings" | "documents">;

interface DrawingRow extends PickRow {
  line: TransmittalDrawing;
  status: string;
}

const DRAWING_GRID =
  "sm:grid sm:grid-cols-[1.25rem_4rem_minmax(0,1.4fr)_minmax(0,1fr)_4.75rem_10.75rem] sm:items-center sm:gap-x-3 lg:grid-cols-[1.25rem_4.5rem_minmax(0,1.2fr)_minmax(0,1.4fr)_minmax(0,0.9fr)_minmax(0,1fr)_4.75rem_10.75rem]";
const DRAWING_COLUMNS: PickColumn<DrawingRow>[] = [
  { header: "SL No", cell: ({ line }) => line.slNo, isNamed: true, className: "tabular-nums" },
  { header: "Drawing", cell: ({ line }) => lineLabel(line), className: PICK_NAME },
  // An item's own drawing goes by the item's name, which is there already.
  { header: "Item", cell: ({ line }) => (line.title ? <span className="line-clamp-2" title={line.item}>{line.item}</span> : ""), className: "sm:max-lg:hidden" },
  { header: "Doc No.", cell: ({ line }) => line.docNo, isNamed: true, className: "sm:max-lg:hidden" },
  { header: "Drawing No.", cell: ({ line }) => line.drawingNo, isNamed: true },
  { header: "Revision", cell: ({ line }) => line.revision },
  {
    header: "Status",
    cell: ({ status }) => (status ? <StatusBadge status={status} tone={pmStatusTone(status)} /> : ""),
  },
];
const DRAWING_FILTER = { label: "Status", of: ({ status }: DrawingRow) => status };

interface DocumentRow extends PickRow {
  line: TransmittalDocument;
  /** "" for one that is no longer in the library. */
  addedOn: string;
}

const DOCUMENT_GRID = "sm:grid sm:grid-cols-[1.25rem_minmax(0,1fr)_10rem_7rem] sm:items-center sm:gap-x-3";
const DOCUMENT_COLUMNS: PickColumn<DocumentRow>[] = [
  { header: "File", cell: ({ line }) => line.fileName || "Unnamed file", className: PICK_NAME },
  { header: "Category", cell: ({ line }) => line.category },
  { header: "Added on", cell: ({ addedOn }) => (addedOn ? formatMdlDate(addedOn) : ""), isNamed: true },
];
const DOCUMENT_FILTER = { label: "Category", of: ({ line }: DocumentRow) => line.category };

const isSameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && [...a].every((id) => b.has(id));

function TransmittalForm({
  target,
  project,
  items,
  earlier,
  vendorNames,
  mayPickDocuments,
  today,
  onSaved,
  onMoved,
  onStale,
  onClose,
}: FormProps) {
  const formId = useId();
  const { user } = useAuth();
  const { toast } = useToast();
  const { log } = useActivityLogger(ACTIVITY_MODULES.PROJECT_MANAGEMENT);
  const returnFocus = useReturnFocus();

  const { stored } = target;
  /** Kept through every try, so a save whose answer was lost cannot make a second transmittal. */
  const [recordId] = useState(() => stored?.id ?? newTransmittalId(project.globalProjectId));
  const { drawings: sendable, notYet } = useMemo(() => sendableDrawings(items), [items]);
  const current = useMemo(() => new Map(sendable.map((entry) => [entry.id, entry])), [sendable]);

  const [opened] = useState(() => {
    const { drawings, documents, ...fields } = stored ? transmittalValues(stored) : newTransmittalValues(today);
    const sent = new Map(drawings.map((line) => [line.drawingId, line]));
    const ticked = stored ? [...sent.keys()] : target.drawingIds.filter((drawingId) => current.has(drawingId));
    return {
      fields: fields as Fields,
      sent,
      ticked: new Set(ticked),
      documents,
      /** Ticked on the register, with nothing to send yet. */
      leftOut: stored ? 0 : target.drawingIds.length - ticked.length,
    };
  });
  const [fields, setFields] = useState(opened.fields);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(opened.ticked);
  /** Drawings that stay as they were sent, whatever the register says of them now. */
  const [asSent, setAsSent] = useState<ReadonlySet<string>>(() => new Set(opened.sent.keys()));
  const [documents, setDocuments] = useState<readonly TransmittalDocument[]>(opened.documents);
  const [isPicking, setIsPicking] = useState(false);
  /** The address the form filled in by itself; "" when it did not. */
  const [broughtEmail, setBroughtEmail] = useState("");
  // Messages wait for the first attempt to save, then follow what is typed.
  const [hasTried, setHasTried] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);

  /* ── the drawings ── */

  const rows = useMemo<DrawingRow[]>(() => {
    const kept = (drawingId: string) => (asSent.has(drawingId) ? opened.sent.get(drawingId) : undefined);
    const gone = [...asSent].flatMap((drawingId) => {
      const line = opened.sent.get(drawingId);
      if (!line || current.has(drawingId)) return [];
      return [{ id: drawingId, line, status: "", words: [line.slNo, line.item, line.title, line.docNo, line.drawingNo].join(" ") }];
    });
    return [
      ...sendable.map((entry) => ({
        id: entry.id,
        line: kept(entry.id) ?? entry.line,
        status: entry.status,
        words: entry.words,
      })),
      // On this transmittal, though the register has nothing to send for them any more.
      ...gone,
    ];
  }, [sendable, current, asSent, opened]);
  const drawings = rows.filter((row) => chosen.has(row.id)).map((row) => row.line);
  const chooseDrawings = (ids: string[], isChosen: boolean) => {
    const changed = new Set(ids);
    setChosen((previous) => (isChosen ? new Set([...previous, ...ids]) : new Set([...previous].filter((id) => !changed.has(id)))));
    // Ticked again, it goes at the revision the register has now.
    if (!isChosen) setAsSent((previous) => new Set([...previous].filter((id) => !changed.has(id))));
  };

  /* ── the documents ── */

  const library = useDocumentLibrary(project.id, isPicking);
  const documentRows = useMemo<DocumentRow[]>(() => {
    const found = library.data?.documents ?? [];
    const inLibrary = new Set(found.map(({ id }) => id));
    const row = (line: TransmittalDocument, addedOn: string, more = "") => ({
      id: line.documentId,
      line,
      addedOn,
      words: `${line.fileName} ${line.category} ${more}`,
    });
    return [
      ...found.map((entry) => row(documentLine(entry), uploadedOn(entry), [entry.linkedLabel, entry.remarks].join(" "))),
      ...opened.documents.filter(({ documentId }) => !inLibrary.has(documentId)).map((line) => row(line, "")),
    ];
  }, [library.data, opened]);
  const chosenDocuments = new Set(documents.map(({ documentId }) => documentId));
  const chooseDocuments = (ids: string[], isChosen: boolean) => {
    const changed = new Set(ids);
    setDocuments((previous) => [
      ...previous.filter(({ documentId }) => !changed.has(documentId)),
      ...(isChosen ? documentRows.filter(({ id }) => changed.has(id)).map(({ line }) => line) : []),
    ]);
  };

  /* ── the form ── */

  const values: TransmittalValues = { ...fields, drawings, documents: [...documents] };
  const problems = transmittalProblems(values);
  const warnings = transmittalWarnings(values, today, current);
  const messages = (field: string) => ({
    error: hasTried ? problems.find((problem) => problem.field === field)?.message : undefined,
    warning: warnings.find((warning) => warning.field === field)?.message,
  });
  const isDirty =
    JSON.stringify(fields) !== JSON.stringify(opened.fields) ||
    !isSameSet(chosen, opened.ticked) ||
    asSent.size !== opened.sent.size ||
    !isSameSet(chosenDocuments, new Set(opened.documents.map(({ documentId }) => documentId)));
  useUnsavedGuard(isDirty);

  const set = (changes: Partial<Fields>) => setFields((previous) => ({ ...previous, ...changes }));
  const recipients = useMemo(() => earlierRecipients(earlier), [earlier]);
  const offeredNames = [
    ...new Set([
      ...recipients.filter(({ type }) => !fields.recipientType || type === fields.recipientType).map(({ name }) => name),
      ...(!fields.recipientType || fields.recipientType === "Vendor" ? vendorNames : []),
    ]),
  ];
  /**
   * A name written to before brings its address along, and takes it away again when the name is
   * changed to another. One that somebody typed is left alone.
   */
  const bringAddress = () => {
    const name = fields.recipientName.trim().toLowerCase();
    const known = name ? recipients.find((entry) => entry.name.toLowerCase() === name) : undefined;
    if (known && !fields.recipientType) set({ recipientType: known.type });
    if (fields.recipientEmail !== broughtEmail) return;
    set({ recipientEmail: known?.email ?? "" });
    setBroughtEmail(known?.email ?? "");
  };

  const requestClose = () => {
    if (isSaving) return;
    if (isDirty) setIsLeaving(true);
    else onClose();
  };

  const save = async () => {
    if (isSaving || !user) return;
    setHasTried(true);
    if (problems.length) {
      showField(`${formId}-${problems[0].field}`);
      return;
    }
    if (stored && !isDirty) {
      onClose();
      return;
    }
    setIsSaving(true);
    try {
      const { transmittal, before } = await saveTransmittal({
        project,
        id: recordId,
        opened: stored,
        values,
        by: { id: user.id, name: user.name },
      });
      void log(
        stored ? "Update Drawing Transmittal" : "Record Drawing Transmittal",
        {
          project: project.projectName,
          transmittal: transmittal.transmittalNo,
          sentTo: transmittal.recipientName,
          changes: transmittalChanges(before ?? newTransmittalValues(""), transmittal),
        },
        {
          recordId: transmittal.id,
          recordRef: transmittal.transmittalNo,
          projectId: project.id,
          actionType: stored ? "UPDATE" : "CREATE",
        },
      );
      toast({
        title: stored ? "Transmittal saved" : `${transmittal.transmittalNo} recorded`,
        description: `${plural(transmittal.drawings.length, "drawing")} to ${transmittal.recipientName}`,
      });
      onSaved(transmittal);
    } catch (error) {
      console.error("Failed to save a drawing transmittal:", error);
      toast({
        title: "The transmittal was not saved",
        description: `${saveFailure(error, "Check the internet, then save again.")} What you entered is still here.`,
        variant: "destructive",
      });
      setIsSaving(false);
      if (error instanceof TransmittalChangedError) onStale();
      if (error instanceof DrawingsMovedError) {
        onMoved(error.drawings);
        showField(`${formId}-drawings`);
      }
    }
  };

  const id = (field: string) => `${formId}-${field}`;
  /** One of the three fixed choices of the form. */
  const choice = (field: "purpose" | "recipientType" | "sentVia", label: string, options: readonly string[]) => (
    <MdlField id={id(field)} label={label} required {...messages(field)}>
      <Select value={fields[field]} disabled={isSaving} onValueChange={(value) => set({ [field]: value })}>
        <SelectTrigger
          id={id(field)}
          className={cn("text-left", fieldEdge(messages(field).error))}
          {...fieldAria(id(field), messages(field), true)}
        >
          <SelectValue placeholder="Choose" />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option} value={option}>
              {option}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </MdlField>
  );
  const drawingError = messages("drawings").error;
  const drawingWarnings = warnings.filter(({ field }) => field === "drawings");

  return (
    <>
      <Dialog open onOpenChange={(open) => !open && requestClose()}>
        <DialogContent className={PM_DIALOG.contentTall} onCloseAutoFocus={returnFocus}>
          <DialogHeader className={PM_DIALOG.header}>
            <DialogTitle className="leading-snug sm:pr-4">
              {stored ? `Edit ${stored.transmittalNo}` : "New transmittal"}
            </DialogTitle>
            <DialogDescription className="[overflow-wrap:anywhere]">{project.projectName}</DialogDescription>
          </DialogHeader>

          <div className={cn(PM_DIALOG.bodyScroll, "space-y-5")}>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <MdlField id={id("transmittalDate")} label="Sent on" required {...messages("transmittalDate")}>
                <Input
                  id={id("transmittalDate")}
                  type="date"
                  value={fields.transmittalDate}
                  disabled={isSaving}
                  className={fieldEdge(messages("transmittalDate").error)}
                  onChange={(event) => set({ transmittalDate: event.target.value })}
                  {...fieldAria(id("transmittalDate"), messages("transmittalDate"), true)}
                />
              </MdlField>
              {choice("purpose", "Purpose", TRANSMITTAL_PURPOSES)}
              {choice("recipientType", "Recipient type", RECIPIENT_TYPES)}
              <MdlField id={id("recipientName")} label="Sent to" required {...messages("recipientName")}>
                <Input
                  id={id("recipientName")}
                  list={id("names")}
                  autoComplete="off"
                  value={fields.recipientName}
                  disabled={isSaving}
                  placeholder="Company or person"
                  className={fieldEdge(messages("recipientName").error)}
                  onChange={(event) => set({ recipientName: event.target.value })}
                  onBlur={bringAddress}
                  {...fieldAria(id("recipientName"), messages("recipientName"), true)}
                />
                <datalist id={id("names")}>
                  {offeredNames.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
              </MdlField>
              <MdlField
                id={id("recipientEmail")}
                label="E-mail"
                tip="For the record only: the app does not send anything. Several addresses go with a comma between them."
                {...messages("recipientEmail")}
              >
                <Input
                  id={id("recipientEmail")}
                  inputMode="email"
                  autoComplete="off"
                  value={fields.recipientEmail}
                  disabled={isSaving}
                  className={fieldEdge(messages("recipientEmail").error)}
                  onChange={(event) => set({ recipientEmail: event.target.value })}
                  {...fieldAria(id("recipientEmail"), messages("recipientEmail"))}
                />
              </MdlField>
              {choice("sentVia", "Sent via", SENT_VIA)}
              <MdlField id={id("remarks")} label="Remarks" className="sm:col-span-2 lg:col-span-3">
                <Textarea
                  id={id("remarks")}
                  rows={2}
                  value={fields.remarks}
                  disabled={isSaving}
                  placeholder="Three sets of prints, folded"
                  onChange={(event) => set({ remarks: event.target.value })}
                />
              </MdlField>
            </div>

            <section
              id={id("drawings")}
              tabIndex={-1}
              aria-label="Drawings"
              aria-describedby={drawingError ? id("drawings-message") : undefined}
              className="space-y-2.5 rounded-md focus-visible:outline-none"
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <h3 className="text-sm font-bold">
                  Drawings
                  <span className="ml-0.5 text-rose-600" aria-hidden="true">
                    *
                  </span>
                </h3>
                <InfoTip label="About the drawings" className="hr-inline-action">
                  Each drawing is recorded at the revision it is at now, with that revision’s file. When the register moves
                  on later, the transmittal stays as it was.
                  {stored ? " One that was on it already keeps its revision. To take the newer one, untick it and tick it again." : ""}
                </InfoTip>
                <span className="ml-auto text-sm" role="status">
                  <b className="tabular-nums">{number(drawings.length)}</b> chosen
                </span>
              </div>
              {drawingError ? (
                <p id={id("drawings-message")} role="alert" className="text-sm font-medium text-rose-600">
                  {drawingError}
                </p>
              ) : null}
              {[
                ...(opened.leftOut
                  ? [`${plural(opened.leftOut, "drawing")} you ticked ${opened.leftOut === 1 ? "has" : "have"} no revision yet, so nothing can be sent for ${opened.leftOut === 1 ? "it" : "them"}.`]
                  : []),
                ...drawingWarnings.map(({ message }) => message),
              ].map((message) => (
                <p key={message} className="flex items-start gap-1.5 text-sm text-amber-800">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{message}</span>
                </p>
              ))}
              {rows.length ? (
                <MdlPickList
                  noun="drawing"
                  placeholder="Drawing, number, item, vendor…"
                  rows={rows}
                  chosen={chosen}
                  onChoose={chooseDrawings}
                  columns={DRAWING_COLUMNS}
                  gridClassName={DRAWING_GRID}
                  filter={DRAWING_FILTER}
                  disabled={isSaving}
                />
              ) : (
                <p className="rounded-xl border border-dashed px-3 py-4 text-sm text-muted-foreground">
                  No drawing can be sent yet. One is listed here once its first round is filled in on the register, or once the
                  vendor’s copy has been collected.
                </p>
              )}
              {rows.length && notYet ? (
                <p className="text-xs text-muted-foreground">
                  {plural(notYet, "drawing")} {notYet === 1 ? "is" : "are"} not listed: no round is filled in and no vendor’s copy
                  has been collected.
                </p>
              ) : null}
            </section>

            {documents.length || mayPickDocuments ? (
              <section id={id("documents")} tabIndex={-1} aria-label="Documents" className="space-y-2.5 focus-visible:outline-none">
                <div className="flex flex-wrap items-center gap-1.5">
                  <h3 className="text-sm font-bold">Documents</h3>
                  <InfoTip label="About the documents" className="hr-inline-action">
                    Files of the project’s document library that went along, such as a covering letter or a calculation. Choosing
                    them needs the right Documents › View.
                  </InfoTip>
                  <span className="ml-auto text-sm" role="status">
                    <b className="tabular-nums">{number(documents.length)}</b> chosen
                  </span>
                </div>
                {messages("documents").error ? (
                  <p role="alert" className="text-sm font-medium text-rose-600">
                    {messages("documents").error}
                  </p>
                ) : null}
                {!isPicking ? (
                  <>
                    {documents.length ? (
                      <ul className="divide-y rounded-xl border border-border/60 text-sm">
                        {documents.map((line) => (
                          <li key={line.documentId} className="flex min-h-10 items-center gap-2 px-3 py-2">
                            <FileFamilyIcon name={line.fileName} />
                            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{line.fileName}</span>
                            <span className="shrink-0 text-xs text-muted-foreground">{line.category}</span>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {mayPickDocuments ? (
                      <Button type="button" variant="outline" size="sm" disabled={isSaving} onClick={() => setIsPicking(true)}>
                        <FilePlus2 className="mr-1.5 h-4 w-4" aria-hidden="true" />
                        {documents.length ? "Change the documents" : "Add documents"}
                      </Button>
                    ) : null}
                  </>
                ) : library.isLoading ? (
                  <div role="status" className="space-y-2">
                    <span className="sr-only">Loading the documents…</span>
                    {Array.from({ length: 3 }, (_, index) => (
                      <Skeleton key={index} className="h-10 w-full" />
                    ))}
                  </div>
                ) : library.error && !library.data ? (
                  <PmLoadError
                    message={`The documents could not be loaded. ${library.error}`}
                    onRetry={library.reload}
                    retrying={library.isFetching}
                  />
                ) : documentRows.length ? (
                  <MdlPickList
                    noun="document"
                    placeholder="File, item, remark…"
                    rows={documentRows}
                    chosen={chosenDocuments}
                    onChoose={chooseDocuments}
                    columns={DOCUMENT_COLUMNS}
                    gridClassName={DOCUMENT_GRID}
                    filter={DOCUMENT_FILTER}
                    disabled={isSaving}
                  />
                ) : (
                  <p className="rounded-xl border border-dashed px-3 py-4 text-sm text-muted-foreground">
                    The project’s document library is empty.
                  </p>
                )}
              </section>
            ) : null}
          </div>

          {hasTried && problems.length && !isSaving ? (
            <p className="flex items-start gap-1.5 text-sm font-medium text-rose-600" role="status">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              {problems.length === 1 ? "One thing is still missing or wrong." : `${problems.length} things are still missing or wrong.`}
            </p>
          ) : null}

          <DialogFooter className={PM_DIALOG.footer}>
            <Button type="button" variant="outline" disabled={isSaving} onClick={requestClose}>
              Cancel
            </Button>
            <Button type="button" disabled={isSaving} onClick={() => void save()}>
              {isSaving ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              ) : stored ? (
                <Save className="mr-2 h-4 w-4" aria-hidden="true" />
              ) : (
                <Send className="mr-2 h-4 w-4" aria-hidden="true" />
              )}
              {isSaving ? "Saving…" : stored ? "Save" : "Record transmittal"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={isLeaving}
        onOpenChange={setIsLeaving}
        title="Leave without saving?"
        description="What you entered on this transmittal will be lost."
        confirmLabel="Leave without saving"
        cancelLabel="Keep editing"
        destructive
        onConfirm={onClose}
      />
    </>
  );
}

/** One per page: `target` says what it is opened on. */
export function MdlTransmittalDialog({ target, ...props }: Omit<FormProps, "target"> & { target: TransmittalTarget | null }) {
  return target ? <TransmittalForm key={target.stored?.id ?? "new"} target={target} {...props} /> : null;
}
