/**
 * The records kept with one guarantee: where its original has been, what the beneficiary acknowledged,
 * its amendments, documents and bank charges. Each is saved together with what it changes on the
 * guarantee and a line of its history.
 */

import {
  collection,
  doc,
  getDoc,
  serverTimestamp,
  writeBatch,
} from "firebase/firestore";
import {
  BG_COLLECTIONS,
  BG_PERMISSION_MODULE,
  bgAmendmentChange,
  bgLabel,
  bgToday,
  custodyAfter,
  isClosedBg,
  toBgDate,
  toBgDateInput,
  type BankGuarantee,
} from "@/lib/bank-guarantee";
import {
  amendmentStep,
  dateWindowProblem,
  type BGSettings,
} from "@/lib/bank-guarantee-config";
import { missingBGFields } from "@/lib/bank-guarantee-fields";
import {
  applyBGAmendment,
  calculateBGCommission,
  type BGActor,
} from "@/lib/bank-guarantee-service";
import { db } from "@/lib/firebase";

/** `add` and `edit` are the rights on `resource` that open the form. */
export const BG_RECORDS = {
  movement: {
    collection: BG_COLLECTIONS.movements,
    resource: "Original BG Movement",
    add: "Add",
    edit: "Edit",
    one: "Movement",
  },
  acknowledgements: {
    collection: BG_COLLECTIONS.acknowledgements,
    resource: "Beneficiary Acknowledgement",
    add: "Add",
    edit: "Edit",
    one: "Acknowledgement",
  },
  amendments: {
    collection: BG_COLLECTIONS.amendments,
    resource: "Extension & Amendment",
    add: "Add",
    edit: "Edit",
    one: "Amendment",
  },
  documents: {
    collection: BG_COLLECTIONS.documents,
    resource: "Document Management",
    add: "Upload",
    edit: "Archive",
    one: "Document",
  },
  commissions: {
    collection: BG_COLLECTIONS.commissions,
    resource: "Commission Reconciliation",
    add: "Add",
    edit: "Edit",
    one: "Charge",
  },
} as const;
export type BGRecordKind = keyof typeof BG_RECORDS;
type Stored = Record<string, any>;
type StoredRow = Stored & {
  id: string;
  status?: string;
  createdBy?: string;
  approvedBy?: string;
};

/** What a record keeps of the guarantee it belongs to. */
export const bgParticulars = (bg: BankGuarantee, actor: BGActor) => ({
  organizationId: actor.organizationId,
  bgId: bg.id,
  bgNumber: bg.bankBgNumber,
  beneficiaryName: bg.beneficiaryName,
  projectName: bg.projectName,
  bankId: bg.bankId,
  bankName: bg.bankName,
  currency: bg.currency,
  updatedBy: actor.userId,
  updatedByName: actor.userName,
});

/** Our figure, the difference from the bank's, and what that says. */
export function commissionFigures(values: Stored, current: Stored | null) {
  // A field hidden in Field Control is not among what was typed: what is stored stands.
  const now = (key: string) => values[key] ?? current?.[key];
  const charged = Number(now("bankChargedCommission") || 0);
  let ours = Number(now("calculatedCommission") || 0);
  if (!ours && Number(now("commissionRate")) > 0)
    ours = calculateBGCommission(
      Number(values.bgAmount || 0),
      Number(now("commissionRate")),
      String(values.calculationFromDate),
      String(values.calculationToDate),
      String(now("calculationBasis") || "DAILY"),
    );
  const difference = Number((charged - ours).toFixed(2));
  const chosen = now("reconciliationStatus");
  return {
    calculatedCommission: ours,
    differenceAmount: difference,
    reconciliationStatus:
      chosen && chosen !== "AUTOMATIC"
        ? chosen
        : difference === 0
          ? "MATCHED"
          : difference > 0
            ? "OVERCHARGED"
            : "UNDERCHARGED",
  };
}

const millis = (value: unknown) => toBgDate(value)?.getTime() || 0;
/** Whether another movement of this original came after the one being saved. */
export function movedSince(
  date: string,
  current: Stored | null,
  movements: readonly StoredRow[],
): boolean {
  return movements.some((row) => {
    if (row.id === current?.id) return false;
    const other = toBgDateInput(row.dispatchDate);
    return (
      other > date ||
      (other === date &&
        Boolean(current) &&
        millis(row.createdAt) > millis(current!.createdAt))
    );
  });
}

export interface BGRecordContext {
  actor: BGActor;
  settings: BGSettings;
  /** Whether this person holds the right to approve extensions and amendments. */
  mayApprove: boolean;
}
/** Saves a new record, or the changes to one. Says whether it changed the guarantee's own terms. */
export async function saveBGRecord(
  kind: BGRecordKind,
  input: {
    /** Documents alone may belong to a request that is not a guarantee yet. */
    bg?: BankGuarantee | null;
    requestId?: string;
    values: Stored;
    current?: StoredRow | null;
    /** The other records of this kind on the guarantee. */
    others?: readonly StoredRow[];
    /** Sends the chosen files once everything else is in order, and gives what to store of them. */
    upload?: () => Promise<Stored>;
  },
  { actor, settings, mayApprove }: BGRecordContext,
): Promise<{ id: string; amended: boolean }> {
  const { bg, requestId = "", values, current = null, others = [] } = input;
  if (!bg && !(kind === "documents" && requestId))
    throw new Error("Choose the Bank Guarantee.");
  if (bg && bg.organizationId !== actor.organizationId && actor.role !== "Super Admin")
    throw new Error("This BG belongs to another organization.");
  const missing = missingBGFields(settings.fields, kind, {
    ...current,
    ...values,
    ...(bg ? { bgId: bg.id } : {}),
  });
  if (missing.length) throw new Error(`Fill in: ${missing.join(", ")}.`);

  const next: Stored = {
    ...values,
    ...(bg
      ? { ...bgParticulars(bg, actor), organizationId: bg.organizationId }
      : {
          organizationId: actor.organizationId,
          requestId,
          updatedBy: actor.userId,
          updatedByName: actor.userName,
        }),
  };
  /** What the record changes on its guarantee. */
  let onBg: Stored | null = null;
  if (kind === "movement") {
    const date = String(values.dispatchDate || "");
    const outside =
      date !== toBgDateInput(current?.dispatchDate) &&
      dateWindowProblem(settings.data, "The movement's date", date, bgToday());
    if (outside) throw new Error(outside);
    // Correcting an earlier movement does not say where the original is today.
    if (!movedSince(date, current, others))
      onBg = {
        currentCustodian: values.currentCustodian,
        ...custodyAfter(String(values.movementType)),
      };
  }
  if (
    kind === "acknowledgements" &&
    ["ACCEPTED", "COMPLETED"].includes(String(values.status))
  )
    onBg = { beneficiaryAcknowledged: true };
  if (kind === "commissions")
    Object.assign(next, commissionFigures(values, current));
  if (kind === "documents" && !current)
    Object.assign(next, {
      module: BG_PERMISSION_MODULE,
      requestId,
      bgId: bg?.id ?? "",
      status: "ACTIVE",
      uploadedBy: actor.userId,
      uploadedByName: actor.userName,
      uploadedAt: serverTimestamp(),
    });
  if (kind === "amendments") {
    if (current?.appliedAt)
      throw new Error(
        "This amendment has already changed the BG. Record a new one instead.",
      );
    const status = String(values.status || "DRAFT");
    const step = amendmentStep(
      settings,
      actor,
      mayApprove,
      current,
      status,
      Boolean(current) &&
        ["amendmentType", "proposedValue"].some(
          (key) => String(values[key] ?? "") !== String(current![key] ?? ""),
        ),
    );
    if ("problem" in step) throw new Error(step.problem);
    Object.assign(next, step);
    // Carried into the BG only when it is completed now, not whenever an old one is corrected.
    next.applyPending =
      status === "COMPLETED" &&
      (current?.status !== "COMPLETED" || Boolean(current?.applyPending));
    if (next.applyPending && isClosedBg(bg!))
      throw new Error("This BG is closed.");
    const change = bgAmendmentChange(
      String(values.amendmentType),
      String(values.proposedValue ?? ""),
    );
    if ("problem" in change) throw new Error(change.problem);
  }

  if (input.upload) Object.assign(next, await input.upload());
  const about = BG_RECORDS[kind];
  const ref = current
    ? doc(db, about.collection, current.id)
    : doc(collection(db, about.collection));
  const batch = writeBatch(db);
  if (current) batch.update(ref, { ...next, updatedAt: serverTimestamp() });
  else
    batch.set(ref, {
      ...next,
      createdBy: actor.userId,
      createdByName: actor.userName,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  if (bg && onBg)
    batch.update(doc(db, BG_COLLECTIONS.guarantees, bg.id), {
      ...onBg,
      updatedBy: actor.userId,
      updatedByName: actor.userName,
      updatedAt: serverTimestamp(),
    });
  const subject =
    values.movementType ||
    values.amendmentType ||
    values.commissionType ||
    (kind === "acknowledgements" ? values.status : "");
  const detail =
    kind === "documents"
      ? String(values.documentType || "")
      : subject
        ? bgLabel(subject)
        : "";
  batch.set(doc(collection(db, BG_COLLECTIONS.audit)), {
    organizationId: actor.organizationId,
    module: BG_PERMISSION_MODULE,
    recordType: `BG_${about.one.toUpperCase()}`,
    recordId: ref.id,
    ...(bg ? { bgId: bg.id } : { requestId }),
    action: `BG_${about.one.toUpperCase()}_${current ? "CHANGED" : "ADDED"}`,
    summary: `${about.one} ${current ? "changed" : "added"}${detail ? `: ${detail}` : ""}`,
    page: `/bank-guarantee/${bg?.id ?? requestId}`,
    userId: actor.userId,
    userName: actor.userName,
    userRole: actor.role || "",
    createdAt: serverTimestamp(),
  });
  await batch.commit();
  const amended = Boolean(next.applyPending)
    ? await applyBGAmendment(ref.id, actor)
    : false;
  return { id: ref.id, amended };
}

/** Approves or refuses an amendment that is waiting for it. */
export async function decideBGAmendment(
  amendmentId: string,
  action: "APPROVE" | "REJECT",
  comments: string,
  context: BGRecordContext,
) {
  const { actor, settings, mayApprove } = context;
  if (action === "REJECT" && !comments.trim())
    throw new Error("Say why it is refused.");
  const snapshot = await getDoc(doc(db, BG_COLLECTIONS.amendments, amendmentId));
  if (!snapshot.exists()) throw new Error("This amendment was not found.");
  const amendment = { ...snapshot.data(), id: snapshot.id } as StoredRow;
  if (amendment.status !== "PENDING_APPROVAL")
    throw new Error("This amendment is not waiting for approval.");
  if (!mayApprove && actor.role !== "Super Admin")
    throw new Error("You do not have the right to approve amendments.");
  // Refusing takes the same standing as approving.
  const step = amendmentStep(
    settings,
    actor,
    mayApprove,
    amendment,
    "APPROVED",
    true,
  );
  if ("problem" in step) throw new Error(step.problem);
  const approved = action === "APPROVE";
  const batch = writeBatch(db);
  batch.update(doc(db, BG_COLLECTIONS.amendments, amendmentId), {
    status: approved ? "APPROVED" : "REJECTED",
    ...(approved ? step : {}),
    decisionComments: comments,
    decidedBy: actor.userId,
    decidedByName: actor.userName,
    decidedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(collection(db, BG_COLLECTIONS.audit)), {
    organizationId: actor.organizationId,
    module: BG_PERMISSION_MODULE,
    recordType: "BG_AMENDMENT",
    recordId: amendmentId,
    bgId: String(amendment.bgId || ""),
    action: `BG_AMENDMENT_${approved ? "APPROVED" : "REJECTED"}`,
    summary: `Amendment ${approved ? "approved" : "refused"}: ${bgLabel(amendment.amendmentType)}`,
    reason: comments,
    page: `/bank-guarantee/${amendment.bgId}`,
    userId: actor.userId,
    userName: actor.userName,
    userRole: actor.role || "",
    createdAt: serverTimestamp(),
  });
  await batch.commit();
}
