"use client";

/**
 * JMC log — every certificate raised on this project. The list is `JmcLogView`; this page answers the
 * permission questions, deletes a certificate after saying what else hangs on it, gives a stuck one to
 * somebody, and opens the certified quantities of one that is through its stages.
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { doc, runTransaction } from "firebase/firestore";
import { FilePlus, History } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { JmcAssign } from "@/components/jmc/jmc-assign";
import { JmcCertifyDialog } from "@/components/jmc/jmc-certify-dialog";
import { JmcLogView } from "@/components/jmc/jmc-log-view";
import {
  JmcAccessDenied,
  JmcLoadingState,
  JmcPageShell,
  JmcProjectNotFound,
} from "@/components/jmc/jmc-page-shell";
import { useJmcRegister } from "@/components/jmc/jmc-shell";
import { useJmcCertifiers } from "@/components/jmc/use-jmc-certifiers";
import { jmcTrail, useProjectManagementJmcContext } from "@/components/jmc/use-jmc-host-context";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { DeleteRecordDialog } from "@/components/project-management/register-tools";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { useAuthorization } from "@/hooks/useAuthorization";
import { logUserActivity } from "@/lib/activity-logger";
import { db } from "@/lib/firebase";
import { jmcSlugify } from "@/lib/jmc-module";
import { formatDay, readableFailure } from "@/lib/project-management-jmc-desk";
import { readBillsFromJmc } from "@/lib/project-management-jmc-entries";
import {
  jmcMoney,
  jmcPrintHref,
  jmcRecords,
  type JmcRecord,
} from "@/lib/project-management-jmc-register";

/** The subcontractors' bills made from the certificate somebody is about to delete. */
interface BillCheck {
  jmcId: string;
  state: "reading" | "known" | "failed";
  bills: string[];
}

function billText({ state, bills }: BillCheck): string {
  if (state === "reading") return "Checking whether a bill was made from it…";
  if (state === "failed") {
    return "It could not be checked whether a subcontractor's bill was made from it. Look before you delete it.";
  }
  if (!bills.length) return "No subcontractor's bill was made from it.";
  const named = bills.slice(0, 5).join(", ");
  const more = bills.length > 5 ? ` and ${bills.length - 5} more` : "";
  return `Made from it: ${bills.length === 1 ? "bill" : "bills"} ${named}${more}. ${bills.length === 1 ? "It stays, but its" : "They stay, but their"} JMC will be gone.`;
}

export default function JmcLogPage() {
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get("project") ?? "";
  // The dashboard's findings open the log on the JMCs they count.
  const where = searchParams?.get("where") ?? "";
  const { toast } = useToast();
  const { user, users } = useAuth();
  const { context, isResolving, notFound, failed, retry, projectName } =
    useProjectManagementJmcContext(mappingId);
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const register = useJmcRegister();
  const { entries, steps, workflow, project } = register;

  const may = (action: string) => !isAuthLoading && can(action, context.permissionResource);
  const canView = may("View Log");
  const canDelete = may("Delete JMC");
  const canAssign = may("Edit Settings");
  const createHref = may("Create JMC Entry") && !notFound ? context.jmcHref("entry") : undefined;

  const records = useMemo(() => jmcRecords(entries, steps), [entries, steps]);
  const [doomed, setDoomed] = useState<JmcRecord | null>(null);
  const [billCheck, setBillCheck] = useState<BillCheck | null>(null);
  const [assigning, setAssigning] = useState<JmcRecord | null>(null);
  const [certifying, setCertifying] = useState<JmcRecord | null>(null);
  const certifiers = useJmcCertifiers({
    workflow,
    projectId: context.globalProjectId,
    userId: user?.id ?? "",
    people: users,
    isNeeded: records.some(({ place }) => place.kind === "through"),
  });

  const askToDelete = (record: JmcRecord) => {
    setDoomed(record);
    setBillCheck({ jmcId: record.id, state: "reading", bills: [] });
    const answer = (state: BillCheck["state"], bills: string[]) =>
      // Another JMC may have been asked about since.
      setBillCheck((current) => (current?.jmcId === record.id ? { jmcId: record.id, state, bills } : current));
    readBillsFromJmc(context.globalProjectId, record.id).then(
      (bills) => answer("known", bills),
      (error) => {
        console.error("The bills made from a JMC could not be read:", error);
        answer("failed", []);
      },
    );
  };

  const remove = async (record: JmcRecord): Promise<string | null> => {
    try {
      const entryRef = doc(db, "projects", context.globalProjectId, "jmcEntries", record.id);
      // In a transaction, so a lost connection is an answer now rather than a deletion later.
      await runTransaction(db, async (transaction) => {
        const current = await transaction.get(entryRef);
        if (!current.exists()) throw new Error("Somebody else has already deleted this JMC. Reload the page.");
        transaction.delete(entryRef);
      });
    } catch (error) {
      console.error("The JMC could not be deleted:", error);
      return readableFailure(error, "The JMC could not be deleted. Try again.");
    }
    void logUserActivity({
      userId: user?.id ?? "unknown",
      userName: user?.name,
      userEmail: user?.email,
      module: context.activityModule,
      action: "Delete JMC Entry",
      recordId: record.id,
      recordRef: record.jmcNo,
      details: { project: jmcSlugify(projectName || mappingId), jmcNo: record.jmcNo, entryId: record.id },
    });
    toast({ title: `JMC ${record.jmcNo} deleted` });
    void register.reload();
    return null;
  };

  if (isAuthLoading || isResolving || register.isLoading) return <JmcLoadingState />;

  if (!canView) {
    return (
      <JmcAccessDenied title="JMC log" description="You do not have permission to view the JMC log. Ask an administrator to give you access." />
    );
  }

  if (!failed && notFound) {
    return <JmcProjectNotFound description="Choose a project to see its JMCs." href="/project-management" />;
  }

  return (
    <JmcPageShell>
      <PageHeader
        title="JMC log"
        icon={History}
        breadcrumbs={jmcTrail({ context, projectName })}
        backHref={context.jmcHref()}
        backLabel="Back to JMC"
        actions={
          createHref ? (
            <Button asChild>
              <Link href={createHref}>
                <FilePlus className="mr-2 h-4 w-4" aria-hidden="true" />
                Create JMC
              </Link>
            </Button>
          ) : undefined
        }
      />

      {failed ? (
        <PmLoadError message="The project could not be read. Check your connection and try again." onRetry={retry} />
      ) : null}
      {register.loadError ? (
        <PmLoadError
          message={register.loadError}
          onRetry={() => void register.reload()}
          retrying={register.isRefreshing}
        />
      ) : null}

      {register.isReady ? (
        <JmcLogView
          key={where}
          initialWhere={where}
          records={records}
          steps={steps}
          people={users}
          projectId={context.globalProjectId}
          projectName={projectName}
          printHref={(record) => jmcPrintHref(project?.projectName, record.id)}
          createHref={createHref}
          onDelete={canDelete ? askToDelete : undefined}
          onAssign={canAssign ? setAssigning : undefined}
          onCertify={certifiers.isOne ? setCertifying : undefined}
          certifyNote={certifiers.note}
        />
      ) : null}

      {assigning ? (
        <JmcAssign
          key={assigning.id}
          record={assigning}
          context={context}
          projectName={projectName}
          onClose={() => setAssigning(null)}
        />
      ) : null}
      {certifying ? (
        <JmcCertifyDialog
          key={certifying.id}
          record={certifying}
          context={context}
          projectName={projectName}
          onClose={() => setCertifying(null)}
        />
      ) : null}

      <DeleteRecordDialog
        record={doomed}
        title="Delete this JMC?"
        describe={(record) => (
          <>
            <span className="block">
              {record.jmcNo || "It has no number"}, dated {formatDay(record.date)}, JMC value {jmcMoney(record.value)}. It cannot
              be brought back.
              {record.certified > 0
                ? ` The ${jmcMoney(record.certified)} certified on it stops counting, so those BOQ quantities can be measured again.`
                : ""}
            </span>
            {billCheck ? <span className="mt-2 block">{billText(billCheck)}</span> : null}
          </>
        )}
        confirmLabel="Delete"
        onClose={() => setDoomed(null)}
        onDelete={remove}
      />
    </JmcPageShell>
  );
}
