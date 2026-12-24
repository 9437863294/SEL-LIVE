"use client";

/**
 * Emailing an RFQ to its vendors.
 *
 * The answer is read in full: a request the server refused used to be reported as "RFQ sent,
 * emailed 0 of 3" and the RFQ was marked Sent although no vendor had heard of it.
 */

import { doc, getDocFromServer, serverTimestamp } from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import { runTransaction } from "@/lib/firestore-safe-writes";
import type { VendorContact } from "@/components/rfq/load-rfqs";
import { endedRfqProblem } from "@/lib/project-management-rfq-closing";
import { RFQ_COLLECTION, formatDate, type Rfq, type RfqStatus } from "@/lib/rfq";

export interface SendResult {
  /** The vendors whose email went out. */
  sent: string[];
  /** The vendors whose email did not. Those with no address are not in either list. */
  failed: string[];
}

const rfqRef = (projectId: string, rfqId: string) => doc(db, "projects", projectId, RFQ_COLLECTION, rfqId);

/**
 * Throws, in words for the user, when nothing was sent at all. That includes an RFQ somebody closed
 * while this page was open: no vendor should be asked for a quote nobody wants any more.
 */
export async function emailRfq({
  rfq,
  projectId,
  projectName,
  vendors,
}: {
  rfq: Pick<Rfq, "id" | "rfqNumber" | "rfqDate" | "dueDate" | "remarks" | "items">;
  projectId: string;
  /** The project's name as vendors know it. */
  projectName: string;
  vendors: readonly VendorContact[];
}): Promise<SendResult> {
  const current = await getDocFromServer(rfqRef(projectId, rfq.id));
  const problem = endedRfqProblem(current.exists() ? current.data().status : null, "nothing was sent");
  if (problem) throw new Error(problem);

  const reachable = vendors.filter((vendor) => vendor.email);
  const response = await fetch("/api/rfq/send", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      // The route sends company-letterhead mail, so it checks who is asking.
      Authorization: `Bearer ${await auth.currentUser?.getIdToken()}`,
    },
    body: JSON.stringify({
      rfqNumber: rfq.rfqNumber,
      // Written out: the route puts these into the letter as they are.
      rfqDate: rfq.rfqDate ? formatDate(rfq.rfqDate) : "",
      dueDate: rfq.dueDate ? formatDate(rfq.dueDate) : "",
      projectName,
      // RFQ Send is checked on this project, so a per-project grant counts.
      globalProjectId: projectId,
      remarks: rfq.remarks,
      items: rfq.items.map(({ description, unit, qty }) => ({ description, unit, qty })),
      vendors: reachable.map(({ id, name, email }) => ({ vendorId: id, name, email })),
    }),
  });

  const answer = (await response.json().catch(() => null)) as {
    ok?: boolean;
    results?: Array<{ vendorId?: string; success?: boolean; error?: string }>;
  } | null;
  if (response.status === 401) throw new Error("You have been signed out. Sign in again, then retry.");
  if (response.status === 403) {
    throw new Error("Your account may not send RFQs on this project. Ask an administrator to give you access.");
  }
  if (!response.ok || !answer?.ok) throw new Error("The email could not be sent. Try again in a few minutes.");

  const delivered = new Set(
    (answer.results ?? []).filter((result) => result.success).map((result) => result.vendorId),
  );
  const sent = reachable.filter((vendor) => delivered.has(vendor.id)).map((vendor) => vendor.name);
  const failed = reachable.filter((vendor) => !delivered.has(vendor.id)).map((vendor) => vendor.name);
  if (!sent.length) {
    console.error("No RFQ email went out:", answer.results);
    throw new Error(
      "None of the emails went out. Check the vendors' addresses in Vendor Management, then try again.",
    );
  }
  return { sent, failed };
}

/**
 * The RFQ is now with the vendors, by email or by hand. Only a draft changes: one that is further on
 * already, because somebody else sent it first and an item was awarded, keeps its status.
 */
export async function markRfqSent(projectId: string, rfqId: string): Promise<void> {
  const reference = rfqRef(projectId, rfqId);
  await runTransaction(db, async (transaction) => {
    const current = await transaction.get(reference);
    const problem = endedRfqProblem(current.exists() ? current.data().status : null, "it stays as it is");
    if (problem) throw new Error(problem);
    if (String(current.data()?.status || "Draft") !== "Draft") return;
    transaction.update(reference, { status: "Sent" satisfies RfqStatus, updatedAt: serverTimestamp() });
  });
}

const list = (names: readonly string[]): string =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/** What to say afterwards: who has it, who does not, and what to do about them. */
export function sendSummary(
  { sent, failed }: SendResult,
  withoutEmail: readonly string[],
): { description: string; needsAttention: boolean } {
  return {
    description: [
      `Emailed to ${list(sent)}.`,
      failed.length ? `The email to ${list(failed)} did not go out: check the address, then send it again.` : "",
      withoutEmail.length
        ? `${list(withoutEmail)} ${withoutEmail.length === 1 ? "has" : "have"} no email address: print the RFQ and give it to them.`
        : "",
    ]
      .filter(Boolean)
      .join(" "),
    needsAttention: failed.length > 0,
  };
}
