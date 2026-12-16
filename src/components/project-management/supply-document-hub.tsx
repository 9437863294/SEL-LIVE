"use client";

/**
 * A supply gate's landing screen — MDCC, Dispatch Instructions, GRN.
 *
 * These three had no landing page at all: `/project-management/mdcc` was a 404, and the only way
 * in was the Supply hub's link straight to `/documents`. Every other screen in Project Management
 * answers to its module base, so a bookmark, a typed URL or a link that lost its suffix fell off
 * a cliff.
 *
 * What it shows is the question this gate actually answers: **what can I raise right now**. The
 * stage above has passed quantity down, some of it is already in flight, and what is left is the
 * work. That reading is the ledger's (`buildSupplyLedgers`), so this page adds no arithmetic of
 * its own.
 *
 * One component, three stages: the stage definition supplies the vocabulary, as it does for the
 * register and the create form.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Loader2,
  Package,
  ShieldAlert,
} from "lucide-react";
import { useAuthorization } from "@/hooks/useAuthorization";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/page-header";
import { DprStat, DprStatStrip } from "@/components/project-management/dpr/reports-parts";
import { formatQuantity } from "@/lib/quantity-format";
import {
  buildSupplyRegisterRows,
  supplyStage,
  type SupplyLedger,
  type SupplyLedgerStage,
} from "@/lib/project-management-supply-ledger";
import { loadSupplyChain, type SupplyChain } from "@/lib/project-management-supply-service";
import {
  SUPPLY_STAGE_CHROME,
  hrefWith,
  useSupplyProject,
} from "@/components/project-management/supply-document-screens";

export function SupplyDocumentHub({ stage }: { stage: SupplyLedgerStage }) {
  const definition = supplyStage(stage);
  const chrome = SUPPLY_STAGE_CHROME[stage];
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get("project") ?? "";
  const { globalProjectId, projectName, isResolving, notFound } = useSupplyProject(mappingId);
  const { can, isLoading: isAuthLoading } = useAuthorization();

  const canView = !isAuthLoading && can("View", definition.permissionResource);
  const canRaise = !isAuthLoading && can(definition.raiseAction, definition.permissionResource);

  const [chain, setChain] = useState<SupplyChain | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  const loadData = useCallback(async () => {
    if (!globalProjectId || !canView) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setLoadError("");
    try {
      setChain(await loadSupplyChain(globalProjectId));
    } catch (error) {
      console.error(`Failed to load the ${definition.label} figures:`, error);
      setLoadError(`The ${definition.label} figures could not be loaded. Your register is unchanged.`);
    } finally {
      setIsLoading(false);
    }
  }, [globalProjectId, canView, definition.label]);

  useEffect(() => {
    if (isAuthLoading) return;
    // Reading the chain once the project resolves is what an effect is for; `loadData` owns its
    // own loading flag, including turning it off when there is nothing to read.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadData();
  }, [isAuthLoading, loadData]);

  const state = chain?.stages[stage] ?? null;

  const reading = useMemo(() => {
    const ledgers: SupplyLedger[] = state ? [...state.ledgers.values()] : [];
    const rows = buildSupplyRegisterRows(state?.docs ?? [], state?.items ?? []);

    const open = rows.filter(
      (row) => row.status === "Open" || row.status === "Partially Completed",
    );
    const ready = ledgers.filter((ledger) => ledger.availableQty > 0);
    const waiting = ledgers.filter((ledger) => ledger.awaitingUpstream);

    return {
      documents: rows.length,
      drafts: rows.filter((row) => row.status === "Draft").length,
      open: open.length,
      openQty: open.reduce((sum, row) => sum + row.presentedQty - row.acceptedQty, 0),
      acceptedQty: rows.reduce((sum, row) => sum + row.acceptedQty, 0),
      rejectedQty: rows.reduce((sum, row) => sum + row.rejectedQty, 0),
      blocking: rows.reduce((sum, row) => sum + row.blockingObservationCount, 0),
      readyLines: ready.length,
      readyQty: ready.reduce((sum, ledger) => sum + ledger.availableQty, 0),
      waitingLines: waiting.length,
      /** The biggest few things that could go on a document today. */
      top: [...ready].sort((a, b) => b.availableQty - a.availableQty).slice(0, 6),
    };
  }, [state]);

  if (isAuthLoading || isResolving) {
    return (
      <main className="min-h-[calc(100dvh-4rem)] space-y-4 p-4 sm:p-6">
        <Skeleton className="h-9 w-64" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((tile) => (
            <Skeleton key={tile} className="h-[86px] rounded-xl" />
          ))}
        </div>
        <Skeleton className="h-64 w-full rounded-xl" />
      </main>
    );
  }

  if (!canView) {
    return (
      <main className="min-h-[calc(100dvh-4rem)] p-4 sm:p-6">
        <Card>
          <CardHeader>
            <CardTitle>Access Denied</CardTitle>
            <CardDescription>
              You do not have permission to view {definition.label}.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex justify-center p-8">
            <ShieldAlert className="h-16 w-16 text-destructive" />
          </CardContent>
        </Card>
      </main>
    );
  }

  if (notFound) {
    return (
      <main className="min-h-[calc(100dvh-4rem)] p-4 sm:p-6">
        <Card>
          <CardHeader>
            <CardTitle>Select a project first</CardTitle>
            <CardDescription>
              Return to Supply and choose a project before opening {definition.label}.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild>
              <Link href="/project-management/supply">Select Project</Link>
            </Button>
          </CardContent>
        </Card>
      </main>
    );
  }

  return (
    <main className="min-h-[calc(100dvh-4rem)] space-y-4 p-4 sm:p-6">
      <PageHeader
        title={definition.label}
        icon={Package}
        backHref={hrefWith("/project-management/supply", mappingId)}
        backLabel="Back to Supply"
      />

      {loadError ? (
        <Card className="border-destructive/40">
          <CardContent className="p-6 text-sm font-semibold text-muted-foreground">
            {loadError}
          </CardContent>
        </Card>
      ) : null}

      {/* A dashboard: figures only. Its pages (New, documents) are in the sub-module's sidebar. */}
      {isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-[68px] rounded-2xl" />
          <Skeleton className="h-[68px] rounded-2xl" />
        </div>
      ) : (
        <div className="space-y-3">
          <DprStatStrip label={`${definition.label} at a glance`} columns={4}>
            <DprStat
              label="Ready to present"
              value={formatQuantity(reading.readyQty)}
              detail={`${reading.readyLines} line${reading.readyLines === 1 ? "" : "s"} the stage above has passed down`}
              accent="#059669"
            />
            <DprStat
              label="Awaiting decision"
              value={String(reading.open)}
              detail={
                reading.openQty > 0
                  ? `${formatQuantity(reading.openQty)} ${definition.presentedLabel.toLowerCase()} and undecided`
                  : "Nothing is in flight"
              }
              accent="#d97706"
            />
            <DprStat
              label={`${definition.label} documents`}
              value={String(reading.documents)}
              detail={
                reading.drafts > 0
                  ? `${reading.drafts} draft${reading.drafts === 1 ? "" : "s"} holding no quantity`
                  : "No drafts"
              }
              accent="#7c3aed"
            />
            <DprStat
              label="Needs attention"
              value={String(reading.blocking)}
              detail={reading.blocking > 0 ? "Open Critical or Major observations block release" : "Nothing blocked"}
              accent="#e11d48"
              valueClassName={reading.blocking > 0 ? "text-destructive" : undefined}
            />
          </DprStatStrip>
          <DprStatStrip label="Quantities through this gate" columns={4}>
            <DprStat
              label={definition.acceptedLabel}
              value={formatQuantity(reading.acceptedQty)}
              detail="So far, on every document"
              accent="#0d9488"
            />
            <DprStat
              label="Not accepted"
              value={formatQuantity(reading.rejectedQty)}
              detail={reading.rejectedQty > 0 ? "Back in the pool" : "None"}
              accent="#f43f5e"
            />
            <DprStat
              label="Lines ready"
              value={String(reading.readyLines)}
              detail={`Can go on a ${definition.docNoun} now`}
              accent="#2563eb"
            />
            <DprStat
              label="Waiting upstream"
              value={String(reading.waitingLines)}
              detail="Not yet passed down by the stage above"
              accent="#64748b"
            />
          </DprStatStrip>
        </div>
      )}

      {isLoading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Reading the chain…
        </p>
      ) : null}
    </main>
  );
}
