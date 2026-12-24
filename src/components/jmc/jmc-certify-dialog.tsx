"use client";

/**
 * The certified quantities of a JMC that is through its stages: entered where none was, or put right,
 * with a reason that goes into its history. At a stage they are entered by the stage's own action.
 *
 * A quantity left empty stays "not certified yet"; one that is on the certificate already cannot be
 * emptied, only changed.
 */

import { useEffect, useId, useRef, useState } from "react";
import { Loader2, Save } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { atFault, useFirstProblem } from "@/components/jmc/certificate-form";
import { DialogFailure } from "@/components/jmc/dialog-failure";
import { useJmcRegister } from "@/components/jmc/jmc-shell";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import { useUnsavedGuard } from "@/components/project-management/use-unsaved-guard";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { InfoTip } from "@/components/shared/info-tip";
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
import { useToast } from "@/hooks/use-toast";
import { logUserActivity } from "@/lib/activity-logger";
import { jmcSlugify, type PmJmcContext } from "@/lib/jmc-module";
import { jmcTotals, type JmcValueItem } from "@/lib/project-management-jmc-dashboard";
import { readableFailure } from "@/lib/project-management-jmc-desk";
import { certifyFinishedJmc, readBillsFromJmc } from "@/lib/project-management-jmc-entries";
import {
  JMC_CERTIFY_ACTION,
  jmcCertifiedChanges,
  jmcCertifiedProblem,
  jmcMoney,
  withJmcCertified,
  type JmcRecord,
} from "@/lib/project-management-jmc-register";
import { plural, qtyWithUnit } from "@/lib/project-management-mc-register";
import { cn } from "@/lib/utils";

/** Mount it while somebody is entering them. */
export function JmcCertifyDialog({
  record,
  context,
  projectName,
  onClose,
}: {
  record: JmcRecord;
  context: PmJmcContext;
  projectName: string;
  onClose: () => void;
}) {
  const id = useId();
  const { toast } = useToast();
  const { user } = useAuth();
  const { workflow, reload } = useJmcRegister();
  const { lines } = record;
  const { globalProjectId } = context;
  const [typed, setTyped] = useState(() => lines.map((line) => (line.certifiedQty === null ? "" : String(line.certifiedQty))));
  const [reason, setReason] = useState("");
  const [wasTried, setWasTried] = useState(false);
  const [failure, setFailure] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const [isLeaveOpen, setIsLeaveOpen] = useState(false);
  const [bills, setBills] = useState<string[] | "failed" | null>(null);
  const busyRef = useRef(false);
  const { formRef, showFirstProblem } = useFirstProblem();

  useEffect(() => {
    let cancelled = false;
    readBillsFromJmc(globalProjectId, record.id).then(
      (found) => {
        if (!cancelled) setBills(found);
      },
      (error) => {
        console.error("The bills made from a JMC could not be read:", error);
        if (!cancelled) setBills("failed");
      },
    );
    return () => {
      cancelled = true;
    };
  }, [globalProjectId, record.id]);

  const changes = jmcCertifiedChanges(lines, typed);
  const problems = lines.map((line, index) => jmcCertifiedProblem(typed[index] ?? "", line));
  const isDirty =
    Boolean(reason.trim()) ||
    lines.some((line, index) => typed[index] !== (line.certifiedQty === null ? "" : String(line.certifiedQty)));
  const certified = jmcTotals(withJmcCertified(record.entry.items, changes) as JmcValueItem[]).certified;
  const canFill = lines.some((line, index) => line.certifiedQty === null && !(typed[index] ?? "").trim());
  useUnsavedGuard(isDirty);

  const requestClose = () => {
    if (busyRef.current) return;
    if (isDirty) setIsLeaveOpen(true);
    else onClose();
  };

  const save = async () => {
    if (busyRef.current || !user) return;
    setWasTried(true);
    if (problems.some(Boolean)) {
      setFailure("");
      showFirstProblem();
      return;
    }
    if (!changes.length) {
      setFailure("No quantity is changed yet.");
      return;
    }
    if (!reason.trim()) {
      setFailure("");
      showFirstProblem();
      return;
    }
    setFailure("");
    busyRef.current = true;
    setIsBusy(true);
    try {
      await certifyFinishedJmc({
        projectId: globalProjectId,
        record,
        steps: workflow,
        changes,
        reason,
        actor: { id: user.id, name: user.name },
      });
      void logUserActivity({
        userId: user.id,
        userName: user.name,
        userEmail: user.email,
        module: context.activityModule,
        action: `JMC ${JMC_CERTIFY_ACTION}`,
        details: {
          project: jmcSlugify(projectName),
          jmcNo: record.jmcNo,
          items: changes.length,
          reason: reason.trim(),
          entryId: record.id,
        },
        recordId: record.id,
        recordRef: record.jmcNo,
      });
      toast({
        title: `Certified quantities of ${record.jmcNo || "the JMC"} saved`,
        description: `${plural(changes.length, "item")} changed. Certified value ${jmcMoney(certified)}.`,
      });
      onClose();
    } catch (error) {
      console.error("The certified quantities could not be saved:", error);
      setFailure(readableFailure(error, "They could not be saved. Try again."));
    } finally {
      busyRef.current = false;
      setIsBusy(false);
      // Whether it was saved or somebody else was first, the list behind has to show it.
      void reload();
    }
  };

  const reasonProblem = wasTried && !reason.trim() ? "Write the reason: it is kept in the history." : "";

  return (
    <>
      <Dialog open onOpenChange={(open) => (open ? undefined : requestClose())}>
        <DialogContent className={cn(PM_DIALOG.contentTall, "sm:max-w-3xl")}>
          <DialogHeader className={PM_DIALOG.header}>
            <DialogTitle className="break-words pr-8 leading-snug">
              Certified quantities of {record.jmcNo || "a JMC without a number"}
            </DialogTitle>
            <DialogDescription className="sr-only">
              What the client certified of each item on a JMC that is through its stages.
            </DialogDescription>
          </DialogHeader>

          <div ref={formRef} className={cn(PM_DIALOG.bodyScroll, "relative space-y-5")}>
            {bills === "failed" || bills?.length ? (
              <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                {bills === "failed"
                  ? "It could not be checked whether a subcontractor’s bill was made from this JMC. A bill keeps the quantities it was made with."
                  : `Made from this JMC: ${bills.length === 1 ? "bill" : "bills"} ${bills.slice(0, 5).join(", ")}${
                      bills.length > 5 ? ` and ${bills.length - 5} more` : ""
                    }. ${bills.length === 1 ? "It keeps the quantities it was" : "They keep the quantities they were"} made with.`}
              </p>
            ) : null}

            <section className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold">
                  {plural(lines.length, "item")}
                  <InfoTip label="About certified quantities" className="hr-inline-action">
                    What the client agreed to of each item, up to what was executed. Only this counts against the BOQ and
                    in Civil progress. Leave a line empty while it is not certified yet.
                  </InfoTip>
                </h3>
                {canFill ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={isBusy}
                    onClick={() =>
                      setTyped((current) =>
                        current.map((value, index) => (value.trim() ? value : String(lines[index]?.executedQty ?? ""))),
                      )
                    }
                  >
                    Fill empty ones with executed
                  </Button>
                ) : null}
              </div>
              <ul className="divide-y divide-border/60 rounded-2xl border border-border/60 bg-card">
                {lines.map((line, index) => {
                  const field = `${id}-qty-${index}`;
                  const problem = problems[index];
                  return (
                    // A certificate's lines keep their places while it is open.
                    <li
                      key={index}
                      className="grid grid-cols-2 gap-x-4 gap-y-2 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_8rem_10rem]"
                    >
                      <div className="col-span-2 min-w-0 text-sm sm:col-span-1">
                        <p className="font-medium">{line.boqSlNo || `Item ${index + 1}`}</p>
                        <p className="line-clamp-2 break-words text-muted-foreground" title={line.description}>
                          {line.description || "—"}
                        </p>
                      </div>
                      <div className="text-sm sm:text-right">
                        <p className="text-xs text-muted-foreground">Executed</p>
                        <p className="mt-1 flex h-10 items-center tabular-nums sm:justify-end">
                          {qtyWithUnit(line.executedQty, line.unit)}
                        </p>
                      </div>
                      <div className="min-w-0">
                        <Label htmlFor={field} className="block text-xs font-normal leading-4 text-muted-foreground">
                          Certified{line.unit ? ` (${line.unit})` : ""}
                          <span className="sr-only"> of {line.boqSlNo || `item ${index + 1}`}</span>
                        </Label>
                        <Input
                          id={field}
                          inputMode="decimal"
                          autoComplete="off"
                          className="mt-1 text-right tabular-nums"
                          value={typed[index] ?? ""}
                          placeholder="Not yet"
                          disabled={isBusy}
                          {...atFault(field, problem)}
                          onChange={(event) => {
                            const { value } = event.target;
                            setTyped((current) => current.map((other, at) => (at === index ? value : other)));
                            setFailure("");
                          }}
                        />
                        {problem ? (
                          <p id={`${field}-problem`} className="mt-1 text-xs font-medium text-rose-700">
                            {problem}
                          </p>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
              <p className="flex flex-wrap justify-between gap-x-4 gap-y-1 px-1 text-sm">
                <span>JMC value {jmcMoney(record.value)}</span>
                <span className="font-medium">
                  Certified value {jmcMoney(certified)}
                  {changes.length ? `, was ${jmcMoney(record.certified)}` : ""}
                </span>
              </p>
            </section>

            <div className="space-y-1.5">
              <Label htmlFor={`${id}-reason`}>
                Reason
                <span className="text-rose-600" aria-hidden="true">
                  {" "}
                  *
                </span>
              </Label>
              <Textarea
                id={`${id}-reason`}
                rows={3}
                value={reason}
                disabled={isBusy}
                required
                {...atFault(`${id}-reason`, reasonProblem)}
                onChange={(event) => {
                  setReason(event.target.value);
                  setFailure("");
                }}
              />
              {reasonProblem ? (
                <p id={`${id}-reason-problem`} className="text-xs font-medium text-rose-700">
                  {reasonProblem}
                </p>
              ) : (
                <p className="text-xs text-muted-foreground">Kept in the history with what each quantity was before.</p>
              )}
            </div>
          </div>

          {failure ? <DialogFailure>{failure}</DialogFailure> : null}
          <DialogFooter className={PM_DIALOG.footer}>
            <Button type="button" variant="outline" disabled={isBusy} onClick={requestClose}>
              Cancel
            </Button>
            <Button type="button" disabled={isBusy} onClick={() => void save()}>
              {isBusy ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Save className="mr-2 h-4 w-4" aria-hidden="true" />
              )}
              {isBusy ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={isLeaveOpen}
        onOpenChange={setIsLeaveOpen}
        title="Leave without saving?"
        description="The quantities you entered are not saved yet."
        confirmLabel="Leave"
        cancelLabel="Stay"
        onConfirm={onClose}
      />
    </>
  );
}
