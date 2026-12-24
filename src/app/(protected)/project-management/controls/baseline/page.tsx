"use client";

/**
 * Baseline: the plan a project is held to. The address says what is shown — one baseline
 * (`?baseline=`), two side by side (`?compare=&with=`), or all of them.
 */

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Layers, SearchX } from "lucide-react";
import { BaselineCompare } from "@/components/project-management/controls/baseline-compare";
import { useBaselineData } from "@/components/project-management/controls/baseline-data";
import { BaselineDetail } from "@/components/project-management/controls/baseline-detail";
import { PlanPage, PlanStripSkeleton } from "@/components/project-management/controls/baseline-frame";
import { BaselineList } from "@/components/project-management/controls/baseline-list";
import { BaselineNewDialog } from "@/components/project-management/controls/baseline-new-dialog";
import { controlsHref, useToday } from "@/components/project-management/controls/controls-ui";
import {
  PmAccessDenied,
  PmLoadError,
  PmSelectProject,
  PmStateCard,
} from "@/components/project-management/pm-page-states";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import type { ProjectBaseline } from "@/lib/project-control-baseline";

export default function BaselinePage() {
  const data = useBaselineData();
  const today = useToday();
  const router = useRouter();
  const params = useSearchParams();
  const { toast } = useToast();

  const [isAdding, setIsAdding] = useState(false);
  const [copyOf, setCopyOf] = useState<ProjectBaseline | null>(null);
  const [deletedId, setDeletedId] = useState("");

  const { project, rights, baselines } = data;
  const mappingId = project?.mappingId ?? "";
  const listHref = controlsHref("baseline", mappingId);
  // For a moment after a baseline is deleted, the address still names it.
  const askedId = params.get("baseline") ?? "";
  const openId = askedId === deletedId ? "" : askedId;
  const opened = baselines.find((baseline) => baseline.id === openId);

  const start = (source: ProjectBaseline | null) => {
    setCopyOf(source);
    setIsAdding(true);
  };
  const frame = (children: ReactNode) => (
    <PlanPage title="Baseline" icon={Layers} project={project}>
      {children}
    </PlanPage>
  );

  let view: ReactNode;
  if (data.isLoading) {
    view = frame(<BaselineSkeleton />);
  } else if (!project) {
    view = frame(<PmSelectProject what="see its baselines" />);
  } else if (!rights.view) {
    view = frame(<PmAccessDenied what="view baselines" />);
  } else if (data.hasFailed && !baselines.length) {
    view = frame(
      <PmLoadError
        message="The baselines could not be loaded. Check the connection and try again."
        onRetry={data.reload}
        retrying={data.isReloading}
      />,
    );
  } else if (opened) {
    view = (
      <BaselineDetail
        key={opened.id}
        baseline={opened}
        data={data}
        today={today}
        onCopy={start}
        onDeleted={(id) => {
          setDeletedId(id);
          router.replace(listHref);
        }}
      />
    );
  } else if (openId) {
    view = frame(
      <PmStateCard
        icon={SearchX}
        title="This baseline is not here"
        text="It may have been deleted, or it belongs to another project."
        action={
          <Button asChild variant="outline">
            <Link href={listHref}>See all baselines</Link>
          </Button>
        }
      />,
    );
  } else if (params.has("compare") || params.has("with")) {
    view = (
      <BaselineCompare data={data} today={today} fromId={params.get("compare") ?? ""} toId={params.get("with") ?? ""} />
    );
  } else {
    view = <BaselineList data={data} today={today} onNew={() => start(null)} />;
  }

  return (
    <>
      {view}
      {project && rights.create ? (
        <BaselineNewDialog
          open={isAdding}
          data={data}
          copyOf={copyOf}
          onOpenChange={setIsAdding}
          onCreated={(baseline) => {
            setIsAdding(false);
            // A copy keeps its dates, and a BOQ may have brought its own.
            const isDated = baseline.lines.every((line) => line.plannedStartDate && line.plannedEndDate);
            toast({
              title: "Draft created",
              description: isDated ? "Check its lines, then approve it." : "Give its lines their dates, then approve it.",
            });
            router.push(controlsHref("baseline", mappingId, { baseline: baseline.id }));
          }}
        />
      ) : null}
    </>
  );
}

function BaselineSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading the baselines">
      <PlanStripSkeleton count={6} className="sm:grid-cols-3 2xl:grid-cols-6" />
      <div className="rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:p-5">
        <Skeleton className="mb-3 h-5 w-48" />
        <Skeleton className="h-64 w-full sm:h-72" />
      </div>
      <div className="space-y-2 rounded-2xl border border-border/60 bg-card p-4 shadow-sm">
        {Array.from({ length: 5 }, (_, index) => (
          <Skeleton key={index} className="h-8 w-full" />
        ))}
      </div>
    </div>
  );
}
