"use client";

import { useEffect, useRef, useState } from "react";
import { countQuotes } from "@/components/rfq/load-rfqs";

/** Vendors who have answered, by RFQ: undefined while it is being counted, null when it could not be. */
export type QuoteCounts = ReadonlyMap<string, number | null>;

/**
 * How many vendors have answered, for the RFQs on screen. The answers are kept under each RFQ, so
 * they are counted on the server: once for each RFQ, and only for the rows being looked at.
 *
 * Give the register a `key` per project, so a count is never shown against another project's RFQ.
 */
export function useQuoteCounts(projectId: string, rfqIds: readonly string[]): QuoteCounts {
  const [counts, setCounts] = useState<QuoteCounts>(new Map());
  const asked = useRef(new Set<string>());
  const isMounted = useRef(false);

  const wanted = rfqIds.join(",");
  useEffect(() => {
    isMounted.current = true;
    for (const rfqId of wanted.split(",")) {
      if (!projectId || !rfqId || asked.current.has(rfqId)) continue;
      asked.current.add(rfqId);
      void countQuotes(projectId, rfqId).then((count) => {
        if (isMounted.current) setCounts((current) => new Map(current).set(rfqId, count));
      });
    }
    return () => {
      isMounted.current = false;
    };
  }, [projectId, wanted]);

  return counts;
}
