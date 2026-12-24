"use client";

/**
 * One transmittal on record: what went out, to whom and at which revision, with each file as it was
 * sent, the cover sheet to print, and who confirmed that it arrived. Recording that, and taking it
 * back when it was a mistake, are done here too.
 */

import { useId, useState } from "react";
import Link from "next/link";
import { CheckCheck, Eye, Loader2, Pencil, Printer, Undo2 } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { Fact, Section } from "@/components/project-management/mdl-drawing-details";
import type { ShownFile } from "@/components/project-management/mdl-file-preview";
import {
  fieldAria,
  fieldEdge,
  MdlField,
  showField,
  useReturnFocus,
} from "@/components/project-management/mdl-form-kit";
import { plural } from "@/components/project-management/mdl-list-parts";
import { transmittalPrintHref, TransmittalStatusBadge } from "@/components/project-management/mdl-transmittal-parts";
import { PM_DIALOG, PmDataList, type PmListColumn } from "@/components/project-management/pm-shell";
import { useUnsavedGuard } from "@/components/project-management/use-unsaved-guard";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { RecordActivity } from "@/components/shared/record-history";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useActivityLogger } from "@/hooks/useActivityLogger";
import { useToast } from "@/hooks/use-toast";
import { ACTIVITY_MODULES } from "@/lib/activity-modules";
import { formatMdlDate } from "@/lib/mdl";
import { saveFailure } from "@/lib/project-management-mdl-files";
import type { DrawingProject } from "@/lib/project-management-mdl-service";
import {
  acknowledgeTransmittal,
  takeBackAcknowledgement,
  TransmittalChangedError,
} from "@/lib/project-management-mdl-transmittal-service";
import {
  acknowledgementProblems,
  daysWaiting,
  lineLabel,
  type DrawingTransmittal,
  type TransmittalDocument,
  type TransmittalDrawing,
} from "@/lib/project-management-mdl-transmittals";
import { cn } from "@/lib/utils";

/* ── recording the acknowledgement ── */

function AcknowledgeForm({
  transmittal,
  project,
  today,
  onSaved,
  onStale,
  onClose,
}: {
  transmittal: DrawingTransmittal;
  project: DrawingProject;
  today: string;
  onSaved: (transmittal: DrawingTransmittal) => void;
  onStale: () => void;
  onClose: () => void;
}) {
  const formId = useId();
  const { user } = useAuth();
  const { toast } = useToast();
  const { log } = useActivityLogger(ACTIVITY_MODULES.PROJECT_MANAGEMENT);
  const returnFocus = useReturnFocus();
  const [values, setValues] = useState({ acknowledgedOn: today, acknowledgedBy: "", acknowledgementRemarks: "" });
  const [hasTried, setHasTried] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  useUnsavedGuard(Boolean(values.acknowledgedBy || values.acknowledgementRemarks));

  const problems = acknowledgementProblems(values, transmittal.transmittalDate, today);
  const messages = (field: string) => ({
    error: hasTried ? problems.find((problem) => problem.field === field)?.message : undefined,
  });
  const set = (changes: Partial<typeof values>) => setValues((current) => ({ ...current, ...changes }));
  const id = (field: string) => `${formId}-${field}`;

  const save = async () => {
    if (isSaving || !user) return;
    setHasTried(true);
    if (problems.length) {
      showField(id(problems[0].field));
      return;
    }
    setIsSaving(true);
    try {
      const saved = await acknowledgeTransmittal({
        projectId: project.globalProjectId,
        id: transmittal.id,
        values,
        by: { id: user.id, name: user.name },
        today,
      });
      void log(
        "Acknowledge Drawing Transmittal",
        {
          project: project.projectName,
          transmittal: saved.transmittalNo,
          sentTo: saved.recipientName,
          changes: {
            status: { from: "Sent", to: "Acknowledged" },
            acknowledgedOn: { from: "", to: saved.acknowledgedOn },
            acknowledgedBy: { from: "", to: saved.acknowledgedBy },
          },
        },
        { recordId: saved.id, recordRef: saved.transmittalNo, projectId: project.id, actionType: "UPDATE" },
      );
      toast({ title: "Acknowledgement recorded", description: `${saved.transmittalNo}, confirmed by ${saved.acknowledgedBy}` });
      onSaved(saved);
      onClose();
    } catch (error) {
      console.error("Failed to record an acknowledgement:", error);
      toast({
        title: "The acknowledgement was not recorded",
        description: saveFailure(error, "Check the internet, then save again. What you entered is still here."),
        variant: "destructive",
      });
      setIsSaving(false);
      if (error instanceof TransmittalChangedError) onStale();
    }
  };

  return (
    <DialogContent className={PM_DIALOG.content} onCloseAutoFocus={returnFocus}>
      <DialogHeader className={PM_DIALOG.header}>
        <DialogTitle className="leading-snug sm:pr-4">Record the acknowledgement</DialogTitle>
        <DialogDescription className="[overflow-wrap:anywhere]">
          {transmittal.transmittalNo} to {transmittal.recipientName}, sent on {formatMdlDate(transmittal.transmittalDate)}
        </DialogDescription>
      </DialogHeader>
      <div className={PM_DIALOG.bodyGrid}>
        <MdlField id={id("acknowledgedOn")} label="Acknowledged on" required {...messages("acknowledgedOn")}>
          <Input
            id={id("acknowledgedOn")}
            type="date"
            min={transmittal.transmittalDate || undefined}
            max={today}
            value={values.acknowledgedOn}
            disabled={isSaving}
            className={fieldEdge(messages("acknowledgedOn").error)}
            onChange={(event) => set({ acknowledgedOn: event.target.value })}
            {...fieldAria(id("acknowledgedOn"), messages("acknowledgedOn"), true)}
          />
        </MdlField>
        <MdlField id={id("acknowledgedBy")} label="Acknowledged by" required {...messages("acknowledgedBy")}>
          <Input
            id={id("acknowledgedBy")}
            value={values.acknowledgedBy}
            disabled={isSaving}
            placeholder="Name, as signed"
            className={fieldEdge(messages("acknowledgedBy").error)}
            onChange={(event) => set({ acknowledgedBy: event.target.value })}
            {...fieldAria(id("acknowledgedBy"), messages("acknowledgedBy"), true)}
          />
        </MdlField>
        <MdlField id={id("acknowledgementRemarks")} label="Remarks" className="sm:col-span-2">
          <Textarea
            id={id("acknowledgementRemarks")}
            rows={2}
            value={values.acknowledgementRemarks}
            disabled={isSaving}
            onChange={(event) => set({ acknowledgementRemarks: event.target.value })}
          />
        </MdlField>
      </div>
      <DialogFooter className={PM_DIALOG.footer}>
        <Button type="button" variant="outline" disabled={isSaving} onClick={onClose}>
          Cancel
        </Button>
        <Button type="button" disabled={isSaving} onClick={() => void save()}>
          {isSaving ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <CheckCheck className="mr-2 h-4 w-4" aria-hidden="true" />
          )}
          {isSaving ? "Saving…" : "Record"}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

/* ── the record ── */

interface DetailsProps {
  transmittal: DrawingTransmittal;
  project: DrawingProject;
  /** 'YYYY-MM-DD' on the reader's calendar. */
  today: string;
  /** Edit on the register. */
  mayEdit: boolean;
  onOpenFile: (file: ShownFile) => void;
  onEdit: (transmittal: DrawingTransmittal) => void;
  /** The record as stored now, after an acknowledgement. */
  onChanged: (transmittal: DrawingTransmittal) => void;
  /** Somebody else changed it meanwhile: it has to be read again. */
  onStale: () => void;
}

/** What went out, one file at a time. */
interface SentLine<T> {
  id: string;
  line: T;
}

function DetailsWindow({ transmittal, project, today, mayEdit, onOpenFile, onEdit, onChanged, onStale }: DetailsProps) {
  const returnFocus = useReturnFocus();
  const { user } = useAuth();
  const { toast } = useToast();
  const { log } = useActivityLogger(ACTIVITY_MODULES.PROJECT_MANAGEMENT);
  const [isAcknowledging, setIsAcknowledging] = useState(false);
  const [isTakingBack, setIsTakingBack] = useState(false);
  const { drawings, documents } = transmittal;
  const isAcknowledged = transmittal.status === "Acknowledged";
  const waiting = daysWaiting(transmittal, today);

  const takeBack = async () => {
    if (!user) return;
    try {
      const saved = await takeBackAcknowledgement({
        projectId: project.globalProjectId,
        id: transmittal.id,
        by: { id: user.id, name: user.name },
      });
      void log(
        "Take Back Transmittal Acknowledgement",
        {
          project: project.projectName,
          transmittal: saved.transmittalNo,
          changes: {
            status: { from: "Acknowledged", to: "Sent" },
            acknowledgedOn: { from: transmittal.acknowledgedOn, to: "" },
            acknowledgedBy: { from: transmittal.acknowledgedBy, to: "" },
          },
        },
        { recordId: saved.id, recordRef: saved.transmittalNo, projectId: project.id, actionType: "UPDATE" },
      );
      toast({ title: "Acknowledgement taken back", description: `${saved.transmittalNo} is waiting to be confirmed again.` });
      onChanged(saved);
    } catch (error) {
      console.error("Failed to take back an acknowledgement:", error);
      toast({
        title: "The acknowledgement was not taken back",
        description: saveFailure(error, "Check the internet, then try again."),
        variant: "destructive",
      });
      if (error instanceof TransmittalChangedError) onStale();
      throw error;
    }
  };

  const openButton = (label: string, file: { fileName: string; fileUrl: string; filePath: string }) =>
    file.fileUrl || file.filePath ? (
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-label={`Open ${label}`}
        onClick={() =>
          onOpenFile({
            url: file.fileUrl,
            path: file.filePath,
            name: file.fileName || label,
            caption: label,
            note: `This is the copy that went out on ${formatMdlDate(transmittal.transmittalDate)}. The register may hold a newer one.`,
          })
        }
      >
        <Eye className="mr-1.5 h-4 w-4" aria-hidden="true" /> Open
      </Button>
    ) : (
      <span className="text-xs text-muted-foreground">No file</span>
    );

  const drawingColumns: PmListColumn<SentLine<TransmittalDrawing>>[] = [
    { header: "Drawing", mobile: "title", cell: ({ line }) => lineLabel(line), className: "min-w-[9rem] font-medium" },
    {
      header: "Item",
      mobile: "title",
      cell: ({ line }) => (line.title ? line.item : null),
      className: "min-w-[10rem] max-w-[18rem]",
    },
    { header: "Doc No.", cell: ({ line }) => line.docNo || "—" },
    { header: "Drawing No.", cell: ({ line }) => line.drawingNo || "—" },
    { header: "Revision", cell: ({ line }) => <span className="font-semibold">{line.revision || "—"}</span> },
    { header: "File", mobile: "footer", cell: ({ line }) => openButton(`${line.revision} of ${lineLabel(line)}`, line) },
  ];
  const documentColumns: PmListColumn<SentLine<TransmittalDocument>>[] = [
    {
      header: "Document",
      mobile: "title",
      cell: ({ line }) => <span className="[overflow-wrap:anywhere]">{line.fileName || "Unnamed file"}</span>,
      className: "min-w-[12rem]",
    },
    { header: "Category", cell: ({ line }) => line.category || "—" },
    { header: "File", mobile: "footer", cell: ({ line }) => openButton(line.fileName || "the document", line) },
  ];

  return (
    <>
      <DialogContent className={cn(PM_DIALOG.contentTall, "sm:max-w-4xl")} onCloseAutoFocus={returnFocus}>
        <DialogHeader className={PM_DIALOG.header}>
          <DialogTitle className="leading-snug [overflow-wrap:anywhere] sm:pr-4">{transmittal.transmittalNo}</DialogTitle>
          <DialogDescription className="[overflow-wrap:anywhere]">
            {transmittal.recipientName ? `Sent to ${transmittal.recipientName}` : project.projectName}
          </DialogDescription>
        </DialogHeader>

        <div className={cn(PM_DIALOG.bodyScroll, "space-y-5")}>
          <div className="flex flex-wrap items-center gap-2">
            <TransmittalStatusBadge status={transmittal.status} />
            {waiting ? <span className="text-sm text-amber-800">{plural(waiting, "day")} without an acknowledgement</span> : null}
          </div>

          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
            <Fact label="Sent on">{formatMdlDate(transmittal.transmittalDate)}</Fact>
            <Fact label="Purpose">{transmittal.purpose}</Fact>
            <Fact label="Sent via">{transmittal.sentVia}</Fact>
            <Fact label="Sent to">{transmittal.recipientName}</Fact>
            <Fact label="Recipient type">{transmittal.recipientType}</Fact>
            <Fact label="E-mail">{transmittal.recipientEmail}</Fact>
            <Fact label="Recorded by">{transmittal.createdByName}</Fact>
            {isAcknowledged ? (
              <>
                <Fact label="Acknowledged on">{formatMdlDate(transmittal.acknowledgedOn)}</Fact>
                <Fact label="Acknowledged by">{transmittal.acknowledgedBy}</Fact>
                <Fact label="Acknowledgement recorded by">{transmittal.acknowledgementRecordedByName}</Fact>
              </>
            ) : null}
            {transmittal.remarks ? (
              <Fact label="Remarks" wide>
                <span className="whitespace-pre-line">{transmittal.remarks}</span>
              </Fact>
            ) : null}
            {transmittal.acknowledgementRemarks ? (
              <Fact label="Remarks on the acknowledgement" wide>
                <span className="whitespace-pre-line">{transmittal.acknowledgementRemarks}</span>
              </Fact>
            ) : null}
          </dl>

          <Section title="Drawings" count={drawings.length}>
            <PmDataList
              rows={drawings.map((line, index) => ({ id: `${line.drawingId}/${index}`, line }))}
              columns={drawingColumns}
            />
          </Section>
          {documents.length ? (
            <Section title="Documents" count={documents.length}>
              <PmDataList
                rows={documents.map((line, index) => ({ id: `${line.documentId}/${index}`, line }))}
                columns={documentColumns}
              />
            </Section>
          ) : null}

          <RecordActivity
            key={transmittal.id}
            recordId={transmittal.id}
            module={ACTIVITY_MODULES.PROJECT_MANAGEMENT}
            sectionClassName="border-t pt-3"
          />
        </div>

        <DialogFooter className={PM_DIALOG.footer}>
          <DialogClose asChild>
            <Button variant="outline">Close</Button>
          </DialogClose>
          {mayEdit && isAcknowledged ? (
            <Button variant="outline" aria-label="Take back the acknowledgement" onClick={() => setIsTakingBack(true)}>
              <Undo2 className="mr-2 h-4 w-4" aria-hidden="true" /> Take back
            </Button>
          ) : null}
          {mayEdit && !isAcknowledged ? (
            <Button variant="outline" onClick={() => onEdit(transmittal)}>
              <Pencil className="mr-2 h-4 w-4" aria-hidden="true" /> Edit
            </Button>
          ) : null}
          {/* A phone's footer has two columns: the last of three takes the whole row. */}
          <Button variant="outline" className="last:odd:col-span-2" asChild>
            <Link href={transmittalPrintHref(project.id, transmittal.id)} target="_blank">
              <Printer className="mr-2 h-4 w-4" aria-hidden="true" /> Cover sheet
            </Link>
          </Button>
          {mayEdit && !isAcknowledged ? (
            <Button onClick={() => setIsAcknowledging(true)}>
              <CheckCheck className="mr-2 h-4 w-4" aria-hidden="true" /> Acknowledge
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>

      <Dialog open={isAcknowledging} onOpenChange={setIsAcknowledging}>
        {isAcknowledging ? (
          <AcknowledgeForm
            transmittal={transmittal}
            project={project}
            today={today}
            onSaved={onChanged}
            onStale={onStale}
            onClose={() => setIsAcknowledging(false)}
          />
        ) : null}
      </Dialog>
      <ConfirmDialog
        open={isTakingBack}
        onOpenChange={setIsTakingBack}
        title="Take back the acknowledgement?"
        description={`${transmittal.transmittalNo} goes back to Sent, and who confirmed it is cleared. The activity log keeps what was there.`}
        confirmLabel="Take it back"
        destructive
        onConfirm={takeBack}
      />
    </>
  );
}

/** One per page. `transmittal` is the one that is open. */
export function MdlTransmittalDetails({
  transmittal,
  onClose,
  ...rest
}: Omit<DetailsProps, "transmittal"> & { transmittal: DrawingTransmittal | null; onClose: () => void }) {
  return (
    <Dialog open={transmittal !== null} onOpenChange={(open) => !open && onClose()}>
      {transmittal ? <DetailsWindow key={transmittal.id} transmittal={transmittal} {...rest} /> : null}
    </Dialog>
  );
}
