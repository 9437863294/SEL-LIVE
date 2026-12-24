"use client";

/**
 * Recording one BOQ item on site: a full-screen form on a phone, one hand, gloves on.
 *
 * What is typed is kept on the phone as it is typed, so nothing is lost when the signal drops, the
 * phone locks or the form is closed. The entry's id is decided with the draft: sending again after a
 * dropped connection finds the copy that did arrive instead of making a second one.
 *
 * A survey sent back for correction is opened in the same form, with what it holds and what was asked
 * for; sending it changes that entry instead of making another (`sendCorrectedSurvey`).
 *
 * With stages configured the entry goes to the first of them and the BOQ item is left alone until
 * the last one approves. With none, the quantity is applied at once — in the same transaction as the
 * entry, so the two can never disagree.
 */

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AlertTriangle, Loader2, Send, WifiOff } from "lucide-react";
import { collection, doc, getDocs, query, serverTimestamp, where } from "firebase/firestore";
import { DialogFailure } from "@/components/jmc/dialog-failure";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import { pmStatusTone } from "@/components/project-management/pm-status-tones";
import { useFieldControl } from "@/components/project-management/use-field-control";
import { useUnsavedGuard } from "@/components/project-management/use-unsaved-guard";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { StatusBadge } from "@/components/shared/status-badge";
import { deviationPctText, formatSignedQuantity } from "@/components/survey/survey-entry-details";
import { SurveyLocationField } from "@/components/survey/survey-location-field";
import { SurveyPhotoField, useSurveyPhotos } from "@/components/survey/survey-photos";
import type { SurveyLimits } from "@/components/survey/use-survey-register";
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
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { db } from "@/lib/firebase";
import { runTransaction } from "@/lib/firestore-safe-writes";
import { formatMoment, readableFailure } from "@/lib/project-management-jmc-desk";
import { classifySurveyDeviation } from "@/lib/project-management-survey";
import { missingFieldText } from "@/lib/project-management-settings-fields";
import {
  applySurveyEntryToBoqInTransaction,
  sendCorrectedSurvey,
  surveyStepDesk,
} from "@/lib/project-management-survey-entries";
import {
  correctionAsked,
  correctionWords,
  hasDraftContent,
  readPhotos,
  readQuantity,
  readSurveyForm,
  surveyFormOf,
  type SurveyDraft,
  type SurveyFormValues,
  type SurveyPhoto,
  type SurveyRecord,
} from "@/lib/project-management-survey-records";
import {
  SURVEY_ENTRY_COLLECTION,
  initialSurveyState,
  isTerminalSurveyStatus,
  type SurveyEntry,
} from "@/lib/project-management-survey-workflow";
import { formatQuantity, toNumber } from "@/lib/quantity-format";
import type { WorkflowStep } from "@/lib/types";
import { cn } from "@/lib/utils";

export interface SurveyItem {
  id: string;
  boqSlNo: string;
  description: string;
  unit: string;
  boqQty: number;
  budgetPrice: number;
  /** The certified quantity now on the BOQ item, if any. */
  surveyedQty: number | null;
  indentedQty: number;
  orderedQty: number;
}

export interface SentSurvey {
  item: SurveyItem;
  quantity: number;
  /** Written straight onto the BOQ item, because no stage is configured. */
  applied: boolean;
  /** The stage it went to, "" when applied. */
  stageName: string;
  /** Nobody is chosen for that stage, so it will sit there until someone is. */
  hasNobody: boolean;
}

/** The connection may be too weak to answer without being gone; do not spin for ever. */
const SEND_TIMEOUT_MS = 60_000;

const subscribeToConnection = (listener: () => void) => {
  window.addEventListener("online", listener);
  window.addEventListener("offline", listener);
  return () => {
    window.removeEventListener("online", listener);
    window.removeEventListener("offline", listener);
  };
};

function withTimeout<T>(work: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(
      () => reject(new Error("The connection is too slow. Try again when the signal is better.")),
      SEND_TIMEOUT_MS,
    );
    work.then(resolve, reject).finally(() => window.clearTimeout(timer));
  });
}

const NOTHING_TYPED: SurveyFormValues = {
  quantity: "",
  remarks: "",
  latitude: "",
  longitude: "",
  accuracyM: null,
  capturedAt: null,
};
const NO_PHOTOS: SurveyPhoto[] = [];

const photoKeys = (photos: readonly SurveyPhoto[]): string => photos.map(({ url }) => url).join(" ");

export function SurveyRecordDialog({
  item,
  correcting = null,
  draft,
  steps,
  limits,
  projectId,
  mappingId,
  person,
  onKeep,
  onForget,
  onClose,
  onSent,
}: {
  item: SurveyItem;
  /** The survey of it that was sent back, to be corrected and sent again; left out for a new one. */
  correcting?: SurveyRecord | null;
  /** What was typed earlier and not sent. */
  draft: SurveyDraft | null;
  steps: WorkflowStep[];
  limits: SurveyLimits;
  projectId: string;
  mappingId: string;
  person: { id: string; name: string };
  /** False when this phone cannot keep a draft. */
  onKeep: (draft: SurveyDraft) => boolean;
  onForget: () => void;
  onClose: () => void;
  onSent: (sent: SentSurvey) => void;
}) {
  const [entryId] = useState(
    () =>
      correcting?.id ??
      draft?.entryId ??
      doc(collection(db, "projects", projectId, SURVEY_ENTRY_COLLECTION)).id,
  );
  /** What the survey held when it was sent, and what the form opened with: that, or the draft of it. */
  const [sentForm] = useState(() => (correcting ? surveyFormOf(correcting) : NOTHING_TYPED));
  const [sentPhotos] = useState(() => (correcting ? readPhotos(correcting.photos) : NO_PHOTOS));
  const [firstPhotos] = useState(() => draft?.photos ?? sentPhotos);
  const [values, setValues] = useState<SurveyFormValues>(() =>
    draft
      ? {
          quantity: draft.quantity,
          remarks: draft.remarks,
          latitude: draft.latitude,
          longitude: draft.longitude,
          accuracyM: draft.accuracyM,
          capturedAt: draft.capturedAt,
        }
      : sentForm,
  );
  const photos = useSurveyPhotos(`project-management/survey/${projectId}/${item.id}`, firstPhotos, sentPhotos);
  const { field } = useFieldControl("surveyRecord");
  const asks = {
    quantity: field("quantity"),
    photos: field("photos"),
    location: field("location"),
    remarks: field("remarks"),
  };
  /** Something was changed since the form opened, so there is something to keep. */
  const [isTouched, setIsTouched] = useState(false);
  /** False once this phone has refused to keep a draft. */
  const [canKeep, setCanKeep] = useState(true);
  const [wasTried, setWasTried] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [failure, setFailure] = useState("");
  const [isDoubtOpen, setIsDoubtOpen] = useState(false);
  const [isLeaveOpen, setIsLeaveOpen] = useState(false);
  const [isDiscardOpen, setIsDiscardOpen] = useState(false);
  const sendingRef = useRef(false);
  const isOnline = useSyncExternalStore(subscribeToConnection, () => navigator.onLine, () => true);

  const { uploaded, uploadingCount, failedCount } = photos;
  // A field taken off the form sends what the survey already held, not what an old draft has for it.
  const reading = readSurveyForm({
    ...values,
    ...(asks.location.visible
      ? {}
      : {
          latitude: sentForm.latitude,
          longitude: sentForm.longitude,
          accuracyM: sentForm.accuracyM,
          capturedAt: sentForm.capturedAt,
        }),
  });
  const remarks = (asks.remarks.visible ? values.remarks : sentForm.remarks).trim();
  const sentWith = asks.photos.visible ? uploaded : sentPhotos;
  /** What an administrator made compulsory and is still empty. */
  const missing = {
    photos: missingFieldText(asks.photos, sentWith.length ? "some" : "") ? "Add at least one photo." : "",
    location:
      missingFieldText(asks.location, reading.location ? "some" : "") &&
      !reading.problems.latitude &&
      !reading.problems.longitude
        ? "Say where it was measured: use your location, or type both coordinates."
        : "",
    remarks: missingFieldText(asks.remarks, remarks),
  };
  const quantity = readQuantity(values.quantity);
  const deviation =
    quantity.value === null
      ? null
      : classifySurveyDeviation(quantity.value, item.boqQty, limits.tolerancePct, limits.plausibilityPct);
  const isDoubtful = deviation?.classification === "Suspected Error";
  const quantityProblem = quantity.problem || (wasTried ? (reading.problems.quantity ?? "") : "");

  /* ---------------- kept on the phone ---------------- */

  const currentDraft = useMemo<Omit<SurveyDraft, "savedAt">>(
    () => ({ ...values, entryId, photos: uploaded }),
    [values, entryId, uploaded],
  );
  const hasContent = hasDraftContent(currentDraft);
  const isChanged = isTouched || photoKeys(uploaded) !== photoKeys(firstPhotos);

  // Read through a ref: keeping a draft re-renders the page, which passes a new function down, and
  // depending on it here would start the timer again for ever.
  const onKeepRef = useRef(onKeep);
  useEffect(() => {
    onKeepRef.current = onKeep;
  });

  useEffect(() => {
    if (!isChanged || isSending) return;
    const timer = window.setTimeout(
      () => setCanKeep(onKeepRef.current({ ...currentDraft, savedAt: new Date().toISOString() })),
      400,
    );
    return () => window.clearTimeout(timer);
  }, [isChanged, isSending, currentDraft]);

  const keepNow = (): boolean => {
    const kept = onKeep({ ...currentDraft, savedAt: new Date().toISOString() });
    setCanKeep(kept);
    return kept;
  };

  useUnsavedGuard(isSending || uploadingCount > 0 || (!canKeep && hasContent));

  const change = (next: Partial<SurveyFormValues>) => {
    setValues((current) => ({ ...current, ...next }));
    setIsTouched(true);
    setFailure("");
  };

  const requestClose = () => {
    if (isSending) return;
    const kept = !isChanged || keepNow();
    // A photo that has not arrived is only in this form, and so is everything when nothing can be kept.
    if (uploadingCount > 0 || failedCount > 0 || (!kept && hasContent)) {
      setIsLeaveOpen(true);
      return;
    }
    onClose();
  };

  /* ---------------- sending ---------------- */

  const send = async (isDoubtAnswered: boolean) => {
    if (sendingRef.current) return;
    setWasTried(true);
    setFailure("");
    const firstProblem =
      reading.problems.quantity || reading.quantity === null
        ? "quantity"
        : missing.photos && !uploadingCount && !failedCount
          ? "photos"
          : reading.problems.latitude || missing.location
            ? "latitude"
            : reading.problems.longitude
              ? "longitude"
              : missing.remarks
                ? "remarks"
                : "";
    if (firstProblem || reading.quantity === null) {
      const control = document.getElementById(`survey-${firstProblem}`);
      control?.scrollIntoView({ behavior: "smooth", block: "center" });
      control?.focus({ preventScroll: true });
      return;
    }
    const corrected = {
      surveyedQty: reading.quantity,
      remarks,
      photos: sentWith,
      location: reading.location,
    };
    if (correcting && !uploadingCount && !failedCount && !correctionWords(correcting, corrected)) {
      setFailure(
        asks.remarks.visible
          ? "Nothing is changed yet. Correct what was asked for, or say in the remarks why it stays as it is."
          : "Nothing is changed yet. Correct what was asked for.",
      );
      return;
    }
    if (uploadingCount > 0) {
      setFailure("Wait for the photos to finish uploading, or remove the ones you do not need.");
      return;
    }
    if (failedCount > 0) {
      setFailure("A photo did not upload. Try it again, or remove it.");
      return;
    }
    if (isDoubtful && !isDoubtAnswered) {
      setIsDoubtOpen(true);
      return;
    }

    sendingRef.current = true;
    setIsSending(true);
    if (isChanged) keepNow();
    const measured = reading.quantity;
    try {
      const sent = await withTimeout(
        correcting
          ? sendCorrectedSurvey({ projectId, entryId, corrected, steps, actor: person })
          : sendSurvey({
              entryId,
              item,
              measured,
              remarks,
              location: reading.location,
              photos: sentWith,
              steps,
              projectId,
              mappingId,
              person,
            }),
      );
      onForget();
      onSent({ item, quantity: measured, ...sent });
    } catch (error) {
      console.error("Failed to send the survey:", error);
      setFailure(
        `${readableFailure(error, "The survey could not be sent. Please try again.")} ${
          canKeep ? "What you entered is kept on this device." : "Keep this form open until it is sent."
        }`,
      );
    } finally {
      sendingRef.current = false;
      setIsSending(false);
    }
  };

  const stageName = steps[0]?.name ?? "";
  const asked = correcting ? correctionAsked(correcting) : null;

  return (
    <>
      <Dialog open onOpenChange={(open) => (open ? undefined : requestClose())}>
        <DialogContent
          className={cn(PM_DIALOG.contentTall, "sm:max-w-2xl")}
          minimisable={false}
          onOpenAutoFocus={(event) => {
            // The quantity is the first thing to enter, whatever comes before it on the form.
            event.preventDefault();
            document.getElementById("survey-quantity")?.focus();
          }}
        >
          <DialogHeader className={PM_DIALOG.header}>
            <DialogTitle>
              {correcting ? "Correct survey" : "Record survey"}: {item.boqSlNo || "no SL No"}
            </DialogTitle>
            <DialogDescription className="line-clamp-3" title={item.description}>
              {item.description}
            </DialogDescription>
          </DialogHeader>

          <div className={cn(PM_DIALOG.bodyScroll, "relative space-y-5")}>
            {!isOnline ? (
              <p className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
                <WifiOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                {canKeep
                  ? "No signal. What you enter is kept on this device; send it when the signal is back."
                  : "No signal. Keep this form open and send it when the signal is back."}
              </p>
            ) : null}
            {correcting ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
                <p>
                  Sent back
                  {asked?.userName ? ` by ${asked.userName}` : ""}
                  {asked?.stepName ? ` at ${asked.stepName}` : ""}
                  {asked?.at ? ` on ${formatMoment(asked.at)}` : ""}
                  {asked?.comment ? ":" : ". No reason was written."}
                </p>
                {asked?.comment ? (
                  <p className="mt-1 whitespace-pre-wrap break-words font-medium">{asked.comment}</p>
                ) : null}
              </div>
            ) : null}
            {draft ? (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-border/60 bg-muted/40 px-3 py-2 text-sm">
                <span className="min-w-0 flex-1 basis-[12rem]">
                  Not sent yet. Kept on this device{draft.savedAt ? ` since ${formatMoment(draft.savedAt)}` : ""}.
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={isSending}
                  onClick={() => setIsDiscardOpen(true)}
                >
                  Discard
                </Button>
              </div>
            ) : null}

            <dl
              className={cn(
                "grid grid-cols-2 gap-x-4 gap-y-2 rounded-xl border border-border/60 px-3 py-2.5 text-sm",
                !correcting && "sm:grid-cols-4",
              )}
            >
              <ItemFigure label="BOQ quantity" value={item.boqQty} unit={item.unit} />
              {correcting ? (
                <ItemFigure label="Sent before" value={toNumber(correcting.surveyedQty)} unit={item.unit} />
              ) : (
                <>
                  <ItemFigure label="Certified now" value={item.surveyedQty} unit={item.unit} />
                  <ItemFigure label="Indented" value={item.indentedQty || null} unit={item.unit} />
                  <ItemFigure label="Ordered" value={item.orderedQty || null} unit={item.unit} />
                </>
              )}
            </dl>

            <div className="space-y-2">
              <Label htmlFor="survey-quantity" className="text-base">
                {asks.quantity.label} <span className="text-rose-600">*</span>
              </Label>
              <div className="flex items-center gap-2">
                <Input
                  id="survey-quantity"
                  inputMode="decimal"
                  autoComplete="off"
                  className="h-14 text-xl font-semibold tabular-nums sm:text-xl"
                  value={values.quantity}
                  disabled={isSending}
                  aria-invalid={quantityProblem ? true : undefined}
                  aria-describedby="survey-quantity-reading"
                  onChange={(event) => change({ quantity: event.target.value })}
                />
                <span className="max-w-[6rem] shrink-0 truncate text-base text-muted-foreground" title={item.unit}>
                  {item.unit || "no unit"}
                </span>
              </div>
              <div id="survey-quantity-reading" aria-live="polite">
                {quantityProblem ? (
                  <p className="text-sm text-rose-700">{quantityProblem}</p>
                ) : deviation ? (
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                    <StatusBadge status={deviation.classification} tone={pmStatusTone(deviation.classification)} />
                    <span className="tabular-nums">
                      {formatSignedQuantity(deviation.deviation)} {item.unit} against the BOQ
                      {item.boqQty ? ` (${deviationPctText(item.boqQty, deviation.deviationPct)})` : ""}
                    </span>
                  </div>
                ) : null}
                {isDoubtful ? (
                  <p className="mt-1.5 flex items-start gap-1.5 text-sm text-rose-700">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    More than {formatQuantity(limits.plausibilityPct)}% away from the BOQ. Check the reading, the unit
                    and the decimal point.
                  </p>
                ) : null}
              </div>
            </div>

            {asks.photos.visible ? (
              <SurveyPhotoField
                photos={photos}
                label={asks.photos.label}
                isRequired={asks.photos.required}
                problem={wasTried ? missing.photos : ""}
                disabled={isSending}
              />
            ) : null}

            {asks.location.visible ? (
              <SurveyLocationField
                label={asks.location.label}
                isRequired={asks.location.required}
                values={values}
                onChange={change}
                problems={wasTried ? reading.problems : {}}
                missing={wasTried ? missing.location : ""}
                disabled={isSending}
              />
            ) : null}

            {asks.remarks.visible ? (
              <div className="space-y-2">
                <Label htmlFor="survey-remarks">
                  {asks.remarks.label}
                  {asks.remarks.required ? <span className="text-rose-600"> *</span> : null}
                </Label>
                <Textarea
                  id="survey-remarks"
                  rows={3}
                  placeholder="For example: measured along the revised alignment, rock below 2 m"
                  value={values.remarks}
                  disabled={isSending}
                  aria-invalid={wasTried && missing.remarks ? true : undefined}
                  aria-describedby={wasTried && missing.remarks ? "survey-remarks-problem" : undefined}
                  onChange={(event) => change({ remarks: event.target.value })}
                />
                {wasTried && missing.remarks ? (
                  <p id="survey-remarks-problem" role="alert" className="text-xs text-rose-700">
                    {missing.remarks}
                  </p>
                ) : null}
              </div>
            ) : null}

            <p className="text-sm text-muted-foreground">
              {stageName
                ? `This goes to ${stageName}${correcting ? " and through every stage again" : ""}. The BOQ item changes only when the last stage approves it.`
                : "No approval stage is set, so this changes the BOQ item at once."}
            </p>
          </div>

          {failure ? <DialogFailure>{failure}</DialogFailure> : null}
          <DialogFooter className={PM_DIALOG.footer}>
            <Button type="button" variant="outline" className="max-sm:h-12" disabled={isSending} onClick={requestClose}>
              {isChanged && canKeep && hasContent ? "Finish later" : "Cancel"}
            </Button>
            <Button type="button" className="max-sm:h-12" disabled={isSending} onClick={() => void send(false)}>
              {isSending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Send className="mr-2 h-4 w-4" aria-hidden="true" />
              )}
              {isSending ? "Sending…" : !stageName ? "Save to BOQ" : correcting ? "Send again" : "Send for review"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={isDoubtOpen}
        onOpenChange={setIsDoubtOpen}
        title={`Is ${values.quantity.trim()} ${item.unit} right?`}
        description={`The BOQ says ${formatQuantity(item.boqQty)} ${item.unit}. A difference this large is usually a wrong unit or a misplaced decimal point.`}
        confirmLabel="Yes, send it"
        cancelLabel="Check again"
        onConfirm={() => {
          // Not awaited: the form shows the sending, and what went wrong if it fails.
          void send(true);
        }}
      />
      <ConfirmDialog
        open={isLeaveOpen}
        onOpenChange={setIsLeaveOpen}
        destructive
        title={
          canKeep ? "Close without the photos?" : correcting ? "Close and lose your changes?" : "Close and lose this survey?"
        }
        description={
          canKeep
            ? "The photos that have not uploaded are lost. The measurement and the photos already uploaded are kept on this device."
            : `This device cannot keep a survey that has not been sent, so closing loses what you entered.${
                correcting ? " The survey itself stays as it was sent." : ""
              }`
        }
        confirmLabel="Close"
        cancelLabel="Stay here"
        onConfirm={onClose}
      />
      <ConfirmDialog
        open={isDiscardOpen}
        onOpenChange={setIsDiscardOpen}
        destructive
        title={correcting ? "Discard your changes?" : "Discard this survey?"}
        description={
          correcting
            ? "What is kept on this device is removed. The survey stays as it was sent, still to be corrected."
            : "The measurement, remarks and photos kept on this device for this item are removed. Nothing has been sent."
        }
        confirmLabel="Discard"
        onConfirm={() => {
          photos.items.forEach((photo) => photos.remove(photo.key));
          onForget();
          onClose();
        }}
      />
    </>
  );
}

function ItemFigure({ label, value, unit }: { label: string; value: number | null; unit: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="truncate tabular-nums" title={value === null ? undefined : `${formatQuantity(value)} ${unit}`}>
        {value === null ? "—" : `${formatQuantity(value)} ${unit}`}
      </dd>
    </div>
  );
}

/** Creates the entry, and applies it to the BOQ item when no stage has to approve it first. */
async function sendSurvey({
  entryId,
  item,
  measured,
  remarks,
  location,
  photos,
  steps,
  projectId,
  mappingId,
  person,
}: {
  entryId: string;
  item: SurveyItem;
  measured: number;
  remarks: string;
  location: SurveyRecord["location"];
  photos: NonNullable<SurveyRecord["photos"]>;
  steps: WorkflowStep[];
  projectId: string;
  mappingId: string;
  person: { id: string; name: string };
}): Promise<{ applied: boolean; stageName: string; hasNobody: boolean }> {
  const entriesRef = collection(db, "projects", projectId, SURVEY_ENTRY_COLLECTION);
  const initial = initialSurveyState(steps);
  const firstStep = steps[initial.currentStepIndex];

  // The list on screen may be an hour old; somebody else may have measured this item since.
  const sameItem = await getDocs(query(entriesRef, where("boqItemId", "==", item.id)));
  const other = sameItem.docs
    .map((entry) => ({ ...entry.data(), id: entry.id }) as SurveyEntry)
    .find((entry) => entry.id !== entryId && !isTerminalSurveyStatus(entry.status));
  if (other) {
    throw new Error(
      `${other.surveyedByName || "Someone else"} has already sent a survey of this item, and it is still in review.`,
    );
  }

  const { assignees, deadline } = firstStep
    ? await surveyStepDesk(firstStep, { projectId, amount: measured * item.budgetPrice })
    : { assignees: [], deadline: null };

  const entry: Omit<SurveyRecord, "id"> = {
    boqItemId: item.id,
    boqSlNo: item.boqSlNo,
    description: item.description,
    unit: item.unit,
    boqQty: item.boqQty,
    budgetPrice: item.budgetPrice,
    surveyedQty: measured,
    remarks,
    surveyedBy: person.id,
    surveyedByName: person.name,
    createdAt: serverTimestamp(),
    status: initial.status,
    currentStepIndex: initial.currentStepIndex,
    currentStepName: initial.currentStepName,
    assignees,
    ...(deadline ? { deadline } : {}),
    actionLogs: [],
    ...(initial.applyToBoq ? { appliedAt: serverTimestamp() } : {}),
    ...(location ? { location } : {}),
    ...(photos.length ? { photos } : {}),
    projectId,
    mappingId,
  };

  const entryRef = doc(entriesRef, entryId);
  await runTransaction(db, async (transaction) => {
    const existing = await transaction.get(entryRef);
    // It did arrive the first time and only the answer was lost. A reviewer may already have acted
    // on it, so it is left exactly as it is.
    if (existing.exists()) return;
    transaction.set(entryRef, entry);
    if (initial.applyToBoq) {
      applySurveyEntryToBoqInTransaction(transaction, projectId, {
        boqItemId: item.id,
        surveyedQty: measured,
        remarks,
        surveyedBy: person.id,
        surveyedByName: person.name,
      });
    }
  });

  return {
    applied: initial.applyToBoq,
    stageName: initial.applyToBoq ? "" : initial.currentStepName,
    hasNobody: Boolean(firstStep) && assignees.length === 0,
  };
}
