"use client";

/**
 * Project Management's module-level reporting screen.
 *
 * The control tower used to sit directly on the module hub, which meant the hub was both a
 * launcher and a dashboard — every visit paid for the tower's fan-out of Firestore reads just to
 * click through to BOQ. It lives here now, so the hub stays a launcher and the reads only happen
 * when somebody actually wants the numbers.
 */

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { FileBarChart2, ShieldAlert } from "lucide-react";
import { collection, getDocs } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/page-header";
import { useAuthorization } from "@/hooks/useAuthorization";
import ProjectControlTower from "@/components/project-management/project-control-tower";

const MODULE_NAME = "Project Management";
const PROJECTS_COLLECTION = "projectManagementProjects";

type ProjectMapping = {
  id: string;
  projectName: string;
  globalProjectId: string;
  globalProjectName: string;
  endDate?: string;
  status: "Active" | "Inactive";
};

export default function ProjectManagementReportsPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { can, canReachPmProject, isLoading: isAuthLoading } = useAuthorization();
  const [projects, setProjects] = useState<ProjectMapping[]>([]);
  const [isLoadingProjects, setIsLoadingProjects] = useState(true);

  // Its own permission (Project Management › Reports › View). It used to borrow BOQ View, which
  // could not be granted or withheld separately from the BOQ itself.
  const canViewReports = can("View", `${MODULE_NAME}.Reports`);
  const selectedProjectId = searchParams?.get("project") ?? "";

  useEffect(() => {
    if (isAuthLoading) return;
    if (!canViewReports) {
      setIsLoadingProjects(false);
      return;
    }

    const loadProjects = async () => {
      setIsLoadingProjects(true);
      try {
        const snapshot = await getDocs(collection(db, PROJECTS_COLLECTION));
        setProjects(
          snapshot.docs
            .map((projectDoc) => ({ id: projectDoc.id, ...projectDoc.data() }) as ProjectMapping)
            // Only the projects this person holds a Project Management right on.
          .filter((project) => project.status === "Active" && canReachPmProject(project.globalProjectId))
            .sort((a, b) => a.projectName.localeCompare(b.projectName)),
        );
      } catch (error) {
        console.error("Failed to load Project Management projects:", error);
        setProjects([]);
      } finally {
        setIsLoadingProjects(false);
      }
    };

    void loadProjects();
  }, [canReachPmProject, canViewReports, isAuthLoading]);

  const selectedProject = useMemo(
    () => projects.find((project) => project.id === selectedProjectId) ?? null,
    [projects, selectedProjectId],
  );

  const handleProjectChange = (projectId: string) => {
    router.replace(`/project-management/reports?project=${encodeURIComponent(projectId)}`);
  };

  if (isAuthLoading || isLoadingProjects) {
    return (
      <main className="min-h-[calc(100dvh-4rem)] space-y-5 p-4 sm:p-6">
        <Skeleton className="h-9 w-64" />
        <Skeleton className="h-80 w-full rounded-xl" />
      </main>
    );
  }

  if (!canViewReports) {
    return (
      <main className="min-h-[calc(100dvh-4rem)] p-4 sm:p-6">
        <Card>
          <CardHeader>
            <CardTitle>Access Denied</CardTitle>
            <CardDescription>You do not have permission to view Project Management reports.</CardDescription>
          </CardHeader>
          <CardContent className="flex justify-center p-8">
            <ShieldAlert className="h-16 w-16 text-destructive" />
          </CardContent>
        </Card>
      </main>
    );
  }

  return (
    <main className="min-h-[calc(100dvh-4rem)] space-y-4 p-4 sm:space-y-5 sm:p-6">
      <PageHeader
        title="Reports"
        description="Commercial, engineering, procurement and site-control indicators across the project."
        icon={FileBarChart2}
        backHref={`/project-management${selectedProjectId ? `?project=${encodeURIComponent(selectedProjectId)}` : ""}`}
        backLabel="Back to Project Management"
        actions={
          projects.length > 0 ? (
            <Select value={selectedProject?.id ?? ""} onValueChange={handleProjectChange}>
              <SelectTrigger className="w-full sm:w-64 sm:shrink-0">
                <SelectValue placeholder="Select project..." />
              </SelectTrigger>
              <SelectContent>
                {projects.map((project) => (
                  <SelectItem key={project.id} value={project.id}>
                    {project.projectName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : undefined
        }
      />

      {selectedProject ? (
        <ProjectControlTower mapping={selectedProject} />
      ) : (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center gap-3 p-6 text-center sm:p-10">
            <FileBarChart2 className="h-10 w-10 text-muted-foreground" />
            <div>
              <p className="font-medium">Select a project</p>
              <p className="text-sm text-muted-foreground">
                {projects.length
                  ? "Choose a project above to see its control tower."
                  : "No active projects yet."}
              </p>
            </div>
            {!projects.length && (
              <Button variant="outline" asChild>
                <Link href="/project-management/settings/projects">Create a project</Link>
              </Button>
            )}
          </CardContent>
        </Card>
      )}
    </main>
  );
}
