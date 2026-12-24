"use client";

/**
 * Project Management's module-level reporting screen.
 *
 * The control tower used to sit directly on the module hub, which meant the hub was both a
 * launcher and a dashboard — every visit paid for the tower's fan-out of Firestore reads just to
 * click through to BOQ. It lives here now, so the hub stays a launcher and the reads only happen
 * when somebody actually wants the numbers.
 */

import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, FileBarChart2, FolderKanban } from "lucide-react";
import { collection, getDocsFromServer } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/page-header";
import {
  PmAccessDenied,
  PmLoadError,
  PmStateCard,
} from "@/components/project-management/pm-page-states";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import ProjectControlTower from "@/components/project-management/project-control-tower";

const MODULE_NAME = "Project Management";
const PROJECTS_COLLECTION = "projectManagementProjects";

type ProjectMapping = {
  id: string;
  projectName: string;
  globalProjectId: string;
  projectCode?: string;
  endDate?: string;
  status: "Active" | "Inactive";
};

export default function ProjectManagementReportsPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { can, canReachPmProject, isLoading: isAuthLoading } = useAuthorization();
  const [projects, setProjects] = useState<ProjectMapping[]>([]);
  const [isFetchingProjects, setIsFetchingProjects] = useState(true);
  const [hasFailed, setHasFailed] = useState(false);
  const [loads, setLoads] = useState(0);

  // Its own permission (Project Management › Reports › View). It used to borrow BOQ View, which
  // could not be granted or withheld separately from the BOQ itself.
  const canViewReports = can("View", `${MODULE_NAME}.Reports`);
  const canViewProjectSettings = can("View", `${MODULE_NAME}.Project Mappings`);
  const selectedProjectId = searchParams?.get("project") ?? "";
  const back = useBackNavigation(
    `/project-management${selectedProjectId ? `?project=${encodeURIComponent(selectedProjectId)}` : ""}`,
    { fallbackLabel: "Back to Project Management" },
  );

  useEffect(() => {
    if (isAuthLoading || !canViewReports) return;
    let isStale = false;

    const loadProjects = async () => {
      setIsFetchingProjects(true);
      try {
        const snapshot = await getDocsFromServer(collection(db, PROJECTS_COLLECTION));
        if (isStale) return;
        setProjects(
          snapshot.docs
            .map((projectDoc) => ({ id: projectDoc.id, ...projectDoc.data() }) as ProjectMapping)
            // Only the projects this person holds a Project Management right on.
            .filter((project) => project.status === "Active" && canReachPmProject(project.globalProjectId))
            .sort((a, b) => (a.projectName ?? "").localeCompare(b.projectName ?? "")),
        );
        setHasFailed(false);
      } catch (error) {
        console.error("Failed to load Project Management projects:", error);
        // What was loaded before stays; the failure is said on the page, not shown as "no projects".
        if (!isStale) setHasFailed(true);
      } finally {
        if (!isStale) setIsFetchingProjects(false);
      }
    };

    void loadProjects();
    return () => {
      isStale = true;
    };
  }, [canReachPmProject, canViewReports, isAuthLoading, loads]);

  const selectedProject = useMemo(() => {
    const chosen = projects.find((project) => project.id === selectedProjectId);
    // Somebody with one project has nothing to choose.
    return chosen ?? (!selectedProjectId && projects.length === 1 ? projects[0] : null);
  }, [projects, selectedProjectId]);

  const handleProjectChange = (projectId: string) => {
    router.replace(`/project-management/reports?project=${encodeURIComponent(projectId)}`);
  };

  const page = (body: ReactNode) => (
    <main className="min-h-[calc(100dvh-4rem)] space-y-4 p-4 sm:p-6">
      <PageHeader
        title="Reports"
        icon={FileBarChart2}
        breadcrumbs={[{ label: MODULE_NAME, href: "/project-management" }]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
        actions={
          projects.length > 0 ? (
            <Select value={selectedProject?.id ?? ""} onValueChange={handleProjectChange}>
              <SelectTrigger aria-label="Project" className="w-full text-left sm:w-72 [&>span]:truncate">
                <SelectValue placeholder="Select a project" />
              </SelectTrigger>
              <SelectContent>
                {projects.map((project) => (
                  <SelectItem key={project.id} value={project.id}>
                    {project.projectName || "Unnamed project"}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : undefined
        }
      />
      {body}
    </main>
  );

  if (!isAuthLoading && !canViewReports) {
    return page(<PmAccessDenied what="view Project Management reports" />);
  }

  if (isAuthLoading || (isFetchingProjects && projects.length === 0)) {
    return page(
      <div role="status" aria-label="Loading projects" className="space-y-4">
        <Skeleton className="h-28 rounded-2xl sm:h-[4.5rem]" />
        <Skeleton className="h-56 rounded-2xl" />
        <Skeleton className="h-40 rounded-2xl" />
      </div>,
    );
  }

  return page(
    <>
      {hasFailed ? (
        <PmLoadError
          message="The projects could not be loaded. Check your connection and try again."
          retrying={isFetchingProjects}
          onRetry={() => setLoads((count) => count + 1)}
        />
      ) : null}

      {selectedProject ? (
        <ProjectControlTower key={selectedProject.id} mapping={selectedProject} />
      ) : hasFailed ? null : projects.length === 0 ? (
        <PmStateCard
          icon={FolderKanban}
          title="No active projects"
          text="Reports are drawn from active projects, and there is none here that you have access to."
          action={
            canViewProjectSettings ? (
              <Button variant="outline" asChild>
                <Link href="/project-management/settings/projects">Open Manage projects</Link>
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          {selectedProjectId ? (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
              <span>The project in this link is not active, or you do not have access to it.</span>
            </div>
          ) : null}
          <PmStateCard icon={FileBarChart2} title="Select a project" text="Choose a project above to see its report." />
        </>
      )}
    </>,
  );
}
