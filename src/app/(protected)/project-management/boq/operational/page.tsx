"use client";

/**
 * Choosing whose Operational BOQ to open, for somebody who arrives without a project. With one in the
 * address (`?project=`) it goes straight there.
 */

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ClipboardCheck, FolderOpen } from "lucide-react";
import { collection, getDocsFromServer } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { PmAccessDenied, PmLoadError, PmStateCard } from "@/components/project-management/pm-page-states";
import { PageHeader } from "@/components/shared/page-header";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuthorization } from "@/hooks/useAuthorization";
import { PM_PROJECT_COLLECTION } from "@/lib/project-management-projects";

const BOQ_PERMISSION = "Project Management.BOQ";

interface ProjectOption {
  /** The Project Management project: a mapping onto a company project, not that project itself. */
  id: string;
  name: string;
  globalProjectId: string;
}

const slugify = (text: string) =>
  text
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^\w-]+/g, "")
    .replace(/--+/g, "-")
    .replace(/^-+|-+$/g, "") ||
  // A name with no Latin letters in it leaves nothing, and the address needs something here.
  "project";

const pathOf = (project: ProjectOption) =>
  `/project-management/boq/operational/${slugify(project.name)}?project=${encodeURIComponent(project.id)}`;

export default function OperationalBoqPage() {
  const router = useRouter();
  const openProject = useSearchParams()?.get("project") ?? "";
  const { can, canReachPmProject, isLoading } = useAuthorization();
  const canView = can("View", BOQ_PERMISSION);

  const [projects, setProjects] = useState<ProjectOption[] | null>(null);
  const [hasFailed, setHasFailed] = useState(false);
  const [isRetrying, setIsRetrying] = useState(false);
  const [attempts, setAttempts] = useState(0);

  useEffect(() => {
    if (isLoading || !canView) return;
    let stale = false;
    getDocsFromServer(collection(db, PM_PROJECT_COLLECTION))
      .then((snapshot) => {
        if (stale) return;
        setProjects(
          snapshot.docs
            .map((entry) => ({ id: entry.id, data: entry.data() }))
            .filter(({ data }) => data.status === "Active")
            .map(({ id, data }) => ({
              id,
              name: String(data.projectName ?? data.globalProjectName ?? "").trim() || "Unnamed project",
              globalProjectId: String(data.globalProjectId ?? ""),
            }))
            .sort((a, b) => a.name.localeCompare(b.name)),
        );
        setHasFailed(false);
      })
      .catch((error: unknown) => {
        console.error("Failed to load the projects:", error);
        if (!stale) setHasFailed(true);
      })
      .finally(() => {
        if (!stale) setIsRetrying(false);
      });
    return () => {
      stale = true;
    };
  }, [attempts, canView, isLoading]);

  // Only the projects this person holds a Project Management right on.
  const reachable = projects?.filter((project) => canReachPmProject(project.globalProjectId));

  const open = (id: string) => {
    const project = reachable?.find((entry) => entry.id === id);
    if (project) router.push(pathOf(project));
  };

  const asked = reachable?.find((project) => project.id === openProject);
  useEffect(() => {
    if (asked) router.replace(pathOf(asked));
  }, [asked, router]);

  return (
    <main className="min-h-[calc(100dvh-4rem)] space-y-4 p-4 sm:p-6">
      <PageHeader
        title="Operational BOQ"
        icon={ClipboardCheck}
        backHref="/project-management"
        backLabel="Back to Project Management"
      />

      {!isLoading && !canView ? (
        <PmAccessDenied what="view the Operational BOQ" />
      ) : hasFailed ? (
        <PmLoadError
          message="The projects could not be read. Check your connection, then try again."
          retrying={isRetrying}
          onRetry={() => {
            setIsRetrying(true);
            setAttempts((count) => count + 1);
          }}
        />
      ) : reachable?.length === 0 ? (
        <PmStateCard
          icon={FolderOpen}
          title="No project to open"
          text="No active project is open to you. Projects are set up in Project Management › Settings › Projects."
        />
      ) : (
        <section className="max-w-md space-y-1.5 rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:p-5">
          <Label htmlFor="operational-boq-project">Project</Label>
          {reachable && !asked ? (
            <Select onValueChange={open}>
              <SelectTrigger id="operational-boq-project" className="text-left">
                <SelectValue placeholder="Choose a project" />
              </SelectTrigger>
              <SelectContent>
                {reachable.map((project) => (
                  <SelectItem key={project.id} value={project.id}>
                    {project.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <Skeleton className="h-10 w-full" />
          )}
        </section>
      )}
    </main>
  );
}
