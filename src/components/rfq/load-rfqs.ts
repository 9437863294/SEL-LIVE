"use client";

/** Reading a project's RFQs, their quotes and their award requests, the same way for every RFQ screen. */

import { collection, doc, getCountFromServer, getDoc, getDocs, query, where } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { workflowStepsFrom } from "@/components/indent/approval-support";
import { fetchBoqItems } from "@/components/indent/load-indents";
import { compareQuotes, type RfqComparison } from "@/lib/project-management-rfq-comparison";
import { timestampMillis } from "@/lib/project-management-indent-register";
import {
  purchaseOrdersOf,
  readAward,
  readQuote,
  readRfq,
  type RfqRecord,
} from "@/lib/project-management-rfq-register";
import {
  DEFAULT_RFQ_AWARD_STEPS,
  RFQ_AWARD_APPROVAL_COLLECTION,
  RFQ_AWARD_WORKFLOW_DOC_ID,
  type RfqAwardApproval,
} from "@/lib/project-management-rfq-workflow";
import { PO_COLLECTION } from "@/lib/purchase-orders";
import {
  RFQ_COLLECTION,
  RFQ_QUOTES_SUBCOLLECTION,
  toNumber,
  type RfqQuote,
} from "@/lib/rfq";
import type { WorkflowStep } from "@/lib/types";
import { VENDOR_COLLECTIONS } from "@/lib/vendor-management";

const rfqs = (projectId: string) => collection(db, "projects", projectId, RFQ_COLLECTION);
const awards = (projectId: string) => collection(db, "projects", projectId, RFQ_AWARD_APPROVAL_COLLECTION);

const quotesOf = (projectId: string, rfqId: string) =>
  collection(db, "projects", projectId, RFQ_COLLECTION, rfqId, RFQ_QUOTES_SUBCOLLECTION);

/** Every RFQ of a project. */
export async function loadRfqs(projectId: string): Promise<RfqRecord[]> {
  const snapshot = await getDocs(rfqs(projectId));
  return snapshot.docs.map((entry) => readRfq(entry.id, entry.data()));
}

async function loadQuotes(projectId: string, rfqId: string): Promise<RfqQuote[]> {
  const snapshot = await getDocs(quotesOf(projectId, rfqId));
  return snapshot.docs.map((entry) => readQuote(entry.id, entry.data()));
}

/** How many vendors have answered an RFQ; null when it could not be counted. */
export async function countQuotes(projectId: string, rfqId: string): Promise<number | null> {
  try {
    const answer = await getCountFromServer(query(quotesOf(projectId, rfqId), where("status", "==", "Received")));
    return answer.data().count;
  } catch (error) {
    console.error("Failed to count the quotes of an RFQ:", error);
    return null;
  }
}

/** Every award request of a project. */
export async function loadAwards(projectId: string): Promise<RfqAwardApproval[]> {
  const snapshot = await getDocs(awards(projectId));
  return snapshot.docs.map((entry) => readAward(entry.id, entry.data()));
}

/** The award approval stages as configured. */
export async function loadAwardSteps(): Promise<WorkflowStep[]> {
  return workflowStepsFrom(
    await getDoc(doc(db, "workflows", RFQ_AWARD_WORKFLOW_DOC_ID)),
    DEFAULT_RFQ_AWARD_STEPS,
  );
}

/** An RFQ and the quotes on it, to check an award against. Null when the RFQ no longer exists. */
export async function loadRfqQuotes(
  projectId: string,
  rfqId: string,
): Promise<{ rfq: RfqRecord; quotes: RfqQuote[] } | null> {
  const [snapshot, quotes] = await Promise.all([getDoc(doc(rfqs(projectId), rfqId)), loadQuotes(projectId, rfqId)]);
  return snapshot.exists() ? { rfq: readRfq(snapshot.id, snapshot.data()), quotes } : null;
}

export interface RfqOrder {
  poNumber: string;
  status: string;
}

/** Purchase orders by id. The RFQ is worth showing without them, so one that cannot be read is left out. */
async function loadOrders(projectId: string, ids: readonly string[]): Promise<Map<string, RfqOrder>> {
  const found = new Map<string, RfqOrder>();
  await Promise.all(
    ids.map(async (id) => {
      try {
        const data = (await getDoc(doc(db, "projects", projectId, PO_COLLECTION, id))).data();
        if (data) found.set(id, { poNumber: String(data.poNumber ?? ""), status: String(data.status ?? "") });
      } catch (error) {
        console.error("Failed to read a purchase order of this RFQ:", error);
      }
    }),
  );
  return found;
}

export interface RfqWithQuotes {
  rfq: RfqRecord;
  quotes: RfqQuote[];
  comparison: RfqComparison;
  /** This RFQ's award requests, oldest first. */
  awards: RfqAwardApproval[];
  /** The purchase orders its items went to, by id. */
  orders: ReadonlyMap<string, RfqOrder>;
}

/** One RFQ with its quotes compared, or null when it no longer exists. */
export async function loadRfq(projectId: string, rfqId: string): Promise<RfqWithQuotes | null> {
  const snapshot = await getDoc(doc(rfqs(projectId), rfqId));
  if (!snapshot.exists()) return null;
  const rfq = readRfq(snapshot.id, snapshot.data());
  const boqItemIds = new Set(rfq.items.map((item) => item.boqItemId).filter(Boolean));
  const [quotes, boqItems, awardSnapshot, orders] = await Promise.all([
    loadQuotes(projectId, rfqId),
    fetchBoqItems(projectId, boqItemIds),
    getDocs(query(awards(projectId), where("rfqId", "==", rfqId))),
    loadOrders(projectId, purchaseOrdersOf(rfq).map((order) => order.poId)),
  ]);
  return {
    rfq,
    quotes,
    comparison: compareQuotes({
      rfq,
      quotes,
      boqRateOf: (id) => toNumber(boqItems.get(id)?.["Budget Price"]),
    }),
    awards: awardSnapshot.docs
      .map((entry) => readAward(entry.id, entry.data()))
      .sort((left, right) => timestampMillis(left.createdAt) - timestampMillis(right.createdAt)),
    orders,
  };
}

/** What an RFQ needs to know of a vendor to reach them. */
export interface VendorContact {
  id: string;
  name: string;
  email: string;
  contactPerson: string;
  phone: string;
}

/** Invited vendors as Vendor Management has them now. One deleted there has a name and nothing else. */
export async function loadVendorContacts(
  invited: ReadonlyArray<{ id: string; name: string }>,
): Promise<VendorContact[]> {
  return Promise.all(
    invited.map(async ({ id, name }) => {
      const data = (await getDoc(doc(db, VENDOR_COLLECTIONS.vendors, id))).data();
      const text = (value: unknown) => String(value ?? "").trim();
      return {
        id,
        name: name || text(data?.vendorName) || "Vendor",
        email: text(data?.email),
        contactPerson: text(data?.contactPerson),
        phone: text(data?.phone),
      };
    }),
  );
}
