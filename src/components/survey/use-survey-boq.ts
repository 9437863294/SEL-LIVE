"use client";

/**
 * The project's BOQ items as the Survey screens read them, with how much of each has been indented
 * and ordered when a screen asks for it.
 *
 * The BOQ has to be read for there to be anything to survey. Indents and purchase orders only add
 * figures, so when one of those reads is refused the items still show and the caller is told which
 * figures are missing — a blank must not be taken for "nothing ordered".
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { collection, getDocs } from "firebase/firestore";
import type { SurveyItem } from "@/components/survey/survey-record-dialog";
import { db } from "@/lib/firebase";
import { storedIndentLines } from "@/lib/project-management-indent-workflow";
import { fromServer } from "@/lib/project-management-jmc-desk";
import { PO_COLLECTION, type PurchaseOrder } from "@/lib/purchase-orders";
import { toNumber } from "@/lib/quantity-format";
import type { BoqItem } from "@/lib/types";

interface LoadedBoq {
  projectId: string;
  /** Null when the BOQ has never been read. */
  items: SurveyItem[] | null;
  failed: boolean;
  supplyFailed: boolean;
}

export interface SurveyBoqState {
  /** In BOQ order. */
  items: SurveyItem[];
  /** False until the BOQ has been read once: an empty list is then no answer. */
  itemsKnown: boolean;
  isLoading: boolean;
  isRefreshing: boolean;
  /** "" when the items are up to date. */
  error: string;
  /** Indented and ordered quantities are missing. */
  supplyFailed: boolean;
  reload: () => Promise<void>;
}

const NO_ITEMS: SurveyItem[] = [];

export function useSurveyBoq(
  globalProjectId: string,
  enabled: boolean,
  { withSupply = false }: { withSupply?: boolean } = {},
): SurveyBoqState {
  const [loaded, setLoaded] = useState<LoadedBoq | null>(null);
  const [isReading, setIsReading] = useState(false);
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    const request = ++requestRef.current;
    if (!enabled || !globalProjectId) {
      setIsReading(false);
      return;
    }
    setIsReading(true);
    const [boqResult, indentResult, orderResult] = await Promise.allSettled([
      getDocs(collection(db, "projects", globalProjectId, "boqItems")).then(fromServer),
      withSupply
        ? getDocs(collection(db, "projects", globalProjectId, "indents")).then(fromServer)
        : Promise.resolve(null),
      withSupply
        ? getDocs(collection(db, "projects", globalProjectId, PO_COLLECTION)).then(fromServer)
        : Promise.resolve(null),
    ]);
    if (request !== requestRef.current) return;

    for (const result of [boqResult, indentResult, orderResult]) {
      if (result.status === "rejected") console.error("Failed to load the BOQ for Survey:", result.reason);
    }

    const add = (totals: Map<string, number>, boqItemId: unknown, quantity: unknown) => {
      const id = String(boqItemId ?? "");
      if (id) totals.set(id, (totals.get(id) ?? 0) + toNumber(quantity));
    };

    const indented = new Map<string, number>();
    if (indentResult.status === "fulfilled") {
      indentResult.value?.docs.forEach((snapshot) => {
        const indent = snapshot.data();
        if (indent.status === "Rejected" || indent.status === "Cancelled") return;
        storedIndentLines(indent).forEach((line) => add(indented, line.boqItemId, line.requestedQty));
      });
    }

    const ordered = new Map<string, number>();
    if (orderResult.status === "fulfilled") {
      orderResult.value?.docs.forEach((snapshot) => {
        const order = snapshot.data() as PurchaseOrder;
        if (order.status !== "Issued" && order.status !== "Received") return;
        (Array.isArray(order.items) ? order.items : []).forEach((line) => add(ordered, line.boqItemId, line.qty));
      });
    }

    const items =
      boqResult.status === "fulfilled"
        ? boqResult.value.docs
            .map((snapshot): SurveyItem => {
              const item = snapshot.data() as BoqItem;
              return {
                id: snapshot.id,
                boqSlNo: String(item["BOQ SL No"] ?? item["SL. No."] ?? ""),
                description: String(item["Description"] ?? ""),
                unit: String(item["Unit"] ?? ""),
                boqQty: toNumber(item["QTY"]),
                budgetPrice: toNumber(item["Budget Price"]),
                surveyedQty: typeof item.surveyedQty === "number" ? item.surveyedQty : null,
                indentedQty: indented.get(snapshot.id) ?? 0,
                orderedQty: ordered.get(snapshot.id) ?? 0,
              };
            })
            .sort((a, b) => a.boqSlNo.localeCompare(b.boqSlNo, undefined, { numeric: true }))
        : null;

    setLoaded((current) => {
      const previous = current?.projectId === globalProjectId ? current : null;
      return {
        projectId: globalProjectId,
        items: items ?? previous?.items ?? null,
        failed: !items,
        supplyFailed: indentResult.status === "rejected" || orderResult.status === "rejected",
      };
    });
    setIsReading(false);
  }, [enabled, globalProjectId, withSupply]);

  useEffect(() => {
    // `load` marks itself as running before its first await, which the rule reads as a setState in
    // this effect. Reading the BOQ once the project is known is what an effect is for.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const hasProject = enabled && Boolean(globalProjectId);
  const current = hasProject && loaded?.projectId === globalProjectId ? loaded : null;
  const isLoading = hasProject && !current;

  return useMemo<SurveyBoqState>(
    () => ({
      items: current?.items ?? NO_ITEMS,
      itemsKnown: Boolean(current?.items),
      isLoading,
      isRefreshing: isReading && !isLoading,
      error: !current?.failed
        ? ""
        : current.items
          ? "The BOQ items could not be refreshed. What is shown may be out of date."
          : "The BOQ items could not be loaded.",
      supplyFailed: Boolean(current?.supplyFailed),
      reload: load,
    }),
    [current, isLoading, isReading, load],
  );
}
