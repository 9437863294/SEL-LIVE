"use client";

/**
 * Project register — every Project Management project in one place, with the execution context the
 * wizard captures (code, type, scope, manager, schedule, lifecycle).
 *
 * Deliberately does NOT compute per-project progress. Progress is derived from the operational
 * registers (see calculateProjectControlTower), which means reading every register for a project;
 * doing that for each row would multiply the cost of this page by the number of projects. Progress
 * therefore lives on the per-project Command Center, where it is computed once for the project
 * actually being looked at. This matches the scaling note already recorded in
 * docs/project-management-readiness.md.
 *
 * This file is the container: permissions, the two Firestore reads and the page header. The screen
 * itself is `ProjectsRegisterView`, which takes all of it as props.
 */

import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { FolderKanban, Link2, SlidersHorizontal } from "lucide-react";
import { collection, getDocsFromServer } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { PM_PROJECT_COLLECTION, type PmProject } from "@/lib/project-management-projects";
import { buildProjectRows, type ProjectRegisterGlobal } from "@/lib/project-management-projects-register";
import { PageHeader } from "@/components/shared/page-header";
import { PmAccessDenied, PmLoadError } from "@/components/project-management/pm-page-states";
import { ProjectsRegisterView } from "@/components/project-management/projects-register-view";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

const MODULE_NAME = "Project Management";

export default function ProjectRegisterPage() {
  const { can, canReachPmProject, isLoading: isAuthLoading } = useAuthorization();
  const back = useBackNavigation("/project-management", { fallbackLabel: "Back to Project Management" });
  const canView = can("View Module", MODULE_NAME);
  const canManage = can("View", `${MODULE_NAME}.Project Mappings`);
  const canOpenSettings = can("View", `${MODULE_NAME}.Settings`);

  /** Null until read once; a later read that fails leaves what was read before on screen. */
  const [projects, setProjects] = useState<PmProject[] | null>(null);
  const [globals, setGlobals] = useState<ReadonlyMap<string, ProjectRegisterGlobal> | null>(null);
  const [failed, setFailed] = useState({ projects: false, globals: false });
  const [isFetching, setIsFetching] = useState(true);
  const [loads, setLoads] = useState(0);

  useEffect(() => {
    if (isAuthLoading || !canView) return;
    let isStale = false;

    const loadData = async () => {
      setIsFetching(true);
      // The global project carries the client, contract value and location — this module reads them
      // but never writes them (that master is shared by several other modules). Read apart, so the
      // register still opens when only the master cannot be read; and from the server, because
      // offline the browser answers "no records" instead of failing.
      const [pmResult, globalResult] = await Promise.allSettled([
        getDocsFromServer(collection(db, PM_PROJECT_COLLECTION)),
        getDocsFromServer(collection(db, "projects")),
      ]);
      if (isStale) return;
      if (pmResult.status === "fulfilled") {
        setProjects(
          pmResult.value.docs
            .map((docSnapshot) => ({ id: docSnapshot.id, ...docSnapshot.data() }) as PmProject)
            // Only the projects this person holds a Project Management right on.
            .filter((project) => canReachPmProject(project.globalProjectId)),
        );
      } else {
        console.error("Failed to load the project register:", pmResult.reason);
      }
      if (globalResult.status === "fulfilled") {
        setGlobals(
          new Map(
            globalResult.value.docs.map((docSnapshot) => [docSnapshot.id, docSnapshot.data() as ProjectRegisterGlobal]),
          ),
        );
      } else {
        console.error("Failed to load the global projects for the register:", globalResult.reason);
      }
      setFailed({ projects: pmResult.status === "rejected", globals: globalResult.status === "rejected" });
      setIsFetching(false);
    };

    void loadData();
    return () => {
      isStale = true;
    };
  }, [canReachPmProject, canView, isAuthLoading, loads]);

  const rows = useMemo(() => buildProjectRows(projects ?? [], globals), [projects, globals]);

  const page = (body: ReactNode) => (
    <main className="min-h-[calc(100dvh-4rem)] space-y-4 p-4 sm:p-6">
      <PageHeader
        title="Projects"
        icon={FolderKanban}
        breadcrumbs={[{ label: MODULE_NAME, href: "/project-management" }]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
        actions={
          canOpenSettings || canManage ? (
            <>
              {canOpenSettings ? (
                <Button variant="outline" asChild>
                  <Link href="/project-management/settings">
                    <SlidersHorizontal className="mr-2 h-4 w-4" aria-hidden="true" />
                    Settings
                  </Link>
                </Button>
              ) : null}
              {canManage ? (
                <Button asChild>
                  <Link href="/project-management/settings/projects">
                    <Link2 className="mr-2 h-4 w-4" aria-hidden="true" />
                    Manage projects
                  </Link>
                </Button>
              ) : null}
            </>
          ) : undefined
        }
      />
      {body}
    </main>
  );

  if (!isAuthLoading && !canView) return page(<PmAccessDenied what="view Project Management projects" />);

  if (isAuthLoading || (projects === null && !failed.projects)) {
    return page(
      <div role="status" aria-label="Loading projects" className="space-y-4">
        <Skeleton className="h-[6.75rem] rounded-2xl sm:h-14" />
        <Skeleton className="h-10 rounded-md" />
        <Skeleton className="h-96 rounded-lg" />
      </div>,
    );
  }

  return page(
    <>
      {failed.projects || failed.globals ? (
        <PmLoadError
          message={
            failed.projects
              ? "The projects could not be loaded. Check your connection and try again."
              : "Clients, contract values and locations could not be loaded. The rest of the list is complete."
          }
          retrying={isFetching}
          onRetry={() => setLoads((count) => count + 1)}
        />
      ) : null}
      {projects ? <ProjectsRegisterView rows={rows} canManage={canManage} /> : null}
    </>,
  );
}
