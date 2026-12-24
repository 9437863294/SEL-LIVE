"use client";

/**
 * Settings › Manage Projects — the container. It holds the permissions, loads the global projects,
 * the module's own projects, the clients and the people, and runs every rule before it writes: Field
 * Control requirements, the timeline, duplicate names and global projects, the activation bar and the
 * allowed lifecycle transitions (all in `project-management-project-form.ts`). The screen itself is
 * `ProjectMappingsView`, which only renders and calls back.
 *
 * The client and the contract value are the company project's (`projects`), which other modules read
 * too: only those fields of it are written, only when they were changed here, and together with the
 * module's own record.
 */

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link2, Plus } from "lucide-react";
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDocsFromServer,
  limit,
  query,
  serverTimestamp,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { runTransaction } from "@/lib/firestore-safe-writes";
import { withDesignations } from "@/lib/people-directory-client";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/components/auth/AuthProvider";
import { logUserActivity } from "@/lib/activity-logger";
import { diffRecords } from "@/lib/audit/audit-diff";
import { PmAccessDenied, PmLoadError } from "@/components/project-management/pm-page-states";
import { useFieldControl } from "@/components/project-management/use-field-control";
import {
  ProjectMappingsView,
  type ProjectWizardTarget,
} from "@/components/project-management/project-mappings-view";
import type {
  MappingClient,
  MappingGlobalProject,
  MappingStaffMember,
  ProjectSaveResult,
} from "@/components/project-management/project-wizard-dialog";
import {
  changedProjectFields,
  companyChanges,
  companyRecord,
  firstProjectProblem,
  projectFormProblems,
  projectRecord,
  type MappingForm,
  type ProjectFormField,
  type ProjectMapping,
} from "@/lib/project-management-project-form";
import { PM_PROJECT_COLLECTION, resolveLifecycle } from "@/lib/project-management-projects";

const PERMISSION_RESOURCE = "Project Management.Project Mappings";

/**
 * What may already be recorded under a project. Deleting the project here does not touch these — it
 * only makes them unreachable, because every Project Management page finds them through it — so a
 * project that holds any of them is not deleted.
 *
 * The first four must be answered. The rest are looked at when they can be read: somebody without
 * the right to read, say, the towers must still be able to delete an empty project.
 */
const HELD_RECORDS: ReadonlyArray<{ path: string; name: string; mustAnswer?: boolean }> = [
  { path: "boqItems", name: "BOQ items", mustAnswer: true },
  { path: "indents", name: "indents", mustAnswer: true },
  { path: "rfqs", name: "RFQs", mustAnswer: true },
  { path: "purchaseOrders", name: "purchase orders", mustAnswer: true },
  { path: "mdlDrawings", name: "drawings" },
  { path: "drawingTransmittals", name: "drawing transmittals" },
  { path: "surveyEntries", name: "survey entries" },
  { path: "scopeWorkPackages", name: "work packages" },
  { path: "dprEntries", name: "daily progress entries" },
  { path: "dprSiteItems", name: "site progress items" },
  { path: "towers", name: "towers" },
  { path: "controlRecords", name: "project control records" },
  { path: "projectBaselines", name: "baselines" },
];

const byName = <T extends { projectName?: string }>(a: T, b: T) =>
  (a.projectName ?? "").localeCompare(b.projectName ?? "");

/** Every project of the module, as the server has it now. */
const readMappings = async (): Promise<ProjectMapping[]> => {
  const snapshot = await getDocsFromServer(collection(db, PM_PROJECT_COLLECTION));
  return snapshot.docs
    .map((mappingDoc) => ({ id: mappingDoc.id, ...mappingDoc.data() }) as ProjectMapping)
    .sort(byName);
};

const readGlobalProjects = async (): Promise<MappingGlobalProject[]> => {
  const snapshot = await getDocsFromServer(collection(db, "projects"));
  return snapshot.docs
    .map((projectDoc) => ({ id: projectDoc.id, ...projectDoc.data() }) as MappingGlobalProject)
    .sort(byName);
};

const readClients = async (): Promise<MappingClient[]> => {
  const snapshot = await getDocsFromServer(collection(db, "clients"));
  return snapshot.docs
    .map((clientDoc) => ({ ...clientDoc.data(), id: clientDoc.id }) as MappingClient)
    .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));
};

/** Team assignment references `users` by id — never copies staff records. */
const readStaff = async (): Promise<MappingStaffMember[]> => {
  const snapshot = await getDocsFromServer(collection(db, "users"));
  const members = snapshot.docs
    .map((userDoc) => {
      const data = userDoc.data() as {
        name?: string;
        email?: string;
        role?: string;
        status?: string;
        employeeId?: string;
        employeeNo?: string;
      };
      return {
        id: userDoc.id,
        name: data.name ?? "",
        email: data.email,
        role: data.role,
        employeeId: data.employeeId,
        employeeNo: data.employeeNo,
        isActive: data.status !== "Inactive",
      };
    })
    .filter((member) => member.name)
    .sort((a, b) => a.name.localeCompare(b.name));
  // Designations joined on so the pickers name a job title rather than the login's permission
  // bundle — see `src/lib/people-directory.ts`.
  return withDesignations(members);
};

type Source = "projects" | "globals" | "clients" | "staff";
const SOURCE_NAMES: Record<Source, string> = {
  projects: "projects",
  globals: "global projects",
  clients: "clients",
  staff: "people",
};

/** "projects, clients and people". */
const NAMES = new Intl.ListFormat("en-GB");

export default function ProjectMappingsPage() {
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const { toast } = useToast();
  const { user } = useAuth();
  const back = useBackNavigation("/project-management/settings", { fallbackLabel: "Back to Settings" });

  /** Each is null until read once; a later read that fails leaves what was read before. */
  const [mappings, setMappings] = useState<ProjectMapping[] | null>(null);
  const [globalProjects, setGlobalProjects] = useState<MappingGlobalProject[] | null>(null);
  const [clients, setClients] = useState<MappingClient[] | null>(null);
  const [staff, setStaff] = useState<MappingStaffMember[] | null>(null);
  const [failed, setFailed] = useState<Source[]>([]);
  const [isFetching, setIsFetching] = useState(true);
  const [loads, setLoads] = useState(0);
  const [wizard, setWizard] = useState<ProjectWizardTarget>(null);

  const canView = can("View", PERMISSION_RESOURCE);
  const canAdd = can("Add", PERMISSION_RESOURCE);
  const canEdit = can("Edit", PERMISSION_RESOURCE);
  const canDelete = can("Delete", PERMISSION_RESOURCE);
  const { field } = useFieldControl("projectMapping");

  useEffect(() => {
    if (isAuthLoading || !canView) return;
    let isStale = false;

    const loadData = async () => {
      setIsFetching(true);
      const [projectsResult, globalsResult, clientsResult, staffResult] = await Promise.allSettled([
        readMappings(),
        readGlobalProjects(),
        readClients(),
        readStaff(),
      ]);
      if (isStale) return;
      if (projectsResult.status === "fulfilled") setMappings(projectsResult.value);
      if (globalsResult.status === "fulfilled") setGlobalProjects(globalsResult.value);
      if (clientsResult.status === "fulfilled") setClients(clientsResult.value);
      if (staffResult.status === "fulfilled") setStaff(staffResult.value);
      const results: Array<[Source, PromiseSettledResult<unknown>]> = [
        ["projects", projectsResult],
        ["globals", globalsResult],
        ["clients", clientsResult],
        ["staff", staffResult],
      ];
      const missing = results.filter(([, result]) => result.status === "rejected");
      missing.forEach(([source, result]) =>
        console.error(`Manage Projects could not read ${source}:`, (result as PromiseRejectedResult).reason),
      );
      setFailed(missing.map(([source]) => source));
      setIsFetching(false);
    };

    void loadData();
    return () => {
      isStale = true;
    };
  }, [canView, isAuthLoading, loads]);

  const names = useMemo(() => new Map((staff ?? []).map((member) => [member.id, member.name])), [staff]);

  const log = (action: string, recordId: string, details: Record<string, unknown>) => {
    if (!user) return;
    void logUserActivity({
      userId: user.id,
      userName: user.name,
      userEmail: user.email,
      module: "Project Management",
      action,
      recordId,
      recordRef: String(details.projectName ?? ""),
      details,
    });
  };

  /** Every rule, then the write. What was typed stays in the form unless this says it was saved. */
  const handleSave = async (form: MappingForm, editing: ProjectMapping | null): Promise<ProjectSaveResult> => {
    if (editing ? !canEdit : !canAdd) {
      return { saved: false, message: `You do not have permission to ${editing ? "change" : "create"} projects.` };
    }

    try {
      // Read again: somebody else may have taken the name or the global project since the page opened.
      const current = await readMappings();
      setMappings(current);
      const stored = editing ? current.find((mapping) => mapping.id === editing.id) : null;
      if (stored === undefined) {
        return { saved: false, message: "This project has been deleted by somebody else, so it cannot be saved." };
      }

      // A status this person left alone is not a move, even when somebody else has moved it since.
      const isStatusKept = editing !== null && form.lifecycle === resolveLifecycle(editing);
      const company = globalProjects?.find((project) => project.id === form.globalProjectId);
      const problem = firstProjectProblem(
        projectFormProblems({
          form: stored && isStatusKept ? { ...form, lifecycle: resolveLifecycle(stored) } : form,
          editing: stored,
          mappings: current,
          knownGlobalIds: globalProjects ? new Set(globalProjects.map((project) => project.id)) : null,
          company,
          hasClients: clients !== null,
          setting: field,
        }),
      );
      if (problem) return { saved: false, ...problem };

      const record = projectRecord({
        form,
        // The names it falls back on are the ones on screen when the form was opened.
        editing,
        globalProject: company,
        names,
      });
      // Against what the form was opened with, so a field somebody else changed meanwhile and this
      // person did not touch is left as they set it.
      const changes = editing ? changedProjectFields(record, editing) : record;
      const isTypeCleared = Boolean(editing?.projectType && !form.projectType);
      const companyEdits = companyChanges(form, company);

      const projectRef = editing
        ? doc(db, PM_PROJECT_COLLECTION, editing.id)
        : doc(collection(db, PM_PROJECT_COLLECTION));
      const companyRef = doc(db, "projects", form.globalProjectId);
      let companyLog: ReturnType<typeof diffRecords> = {};
      // Both records or neither. The client is read once more, for the name it has now.
      const lost = await runTransaction(
        db,
        async (transaction): Promise<{ field: ProjectFormField; message: string } | null> => {
          const [companyNow, client] = await Promise.all([
            Object.keys(companyEdits).length ? transaction.get(companyRef) : null,
            companyEdits.clientId ? transaction.get(doc(db, "clients", companyEdits.clientId)) : null,
          ]);
          if (companyNow && !companyNow.exists()) {
            return { field: "globalProjectId", message: "This global project has been deleted. Choose another one." };
          }
          if (client && !client.exists()) {
            return { field: "clientId", message: "This client has been deleted. Choose another one." };
          }
          if (editing) {
            transaction.update(projectRef, {
              ...changes,
              ...(isTypeCleared ? { projectType: deleteField() } : {}),
              updatedAt: serverTimestamp(),
            });
          } else {
            transaction.set(projectRef, { ...changes, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
          }
          if (companyNow) {
            const fields = companyRecord(companyEdits, String(client?.data()?.name ?? ""));
            transaction.update(
              companyRef,
              Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, value ?? deleteField()])),
            );
            companyLog = diffRecords(companyNow.data(), fields, { ignore: ["clientId"] });
          }
          return null;
        },
      );
      if (lost) return { saved: false, ...lost };

      if (editing) {
        log("Update Project Mapping", projectRef.id, {
          projectName: record.projectName,
          changes: {
            ...diffRecords(editing as unknown as Record<string, unknown>, {
              ...changes,
              ...(isTypeCleared ? { projectType: "" } : {}),
            }),
            ...companyLog,
          },
        });
        toast({ title: "Project saved", description: String(record.projectName) });
      } else {
        log("Create Project Mapping", projectRef.id, {
          projectName: record.projectName,
          globalProjectName: record.globalProjectName,
          ...(Object.keys(companyLog).length ? { changes: companyLog } : {}),
        });
        toast({ title: "Project created", description: String(record.projectName) });
      }
    } catch (error) {
      console.error("Failed to save the project:", error);
      return {
        saved: false,
        message: "The project could not be saved. Nothing you typed is lost: check your connection and try again.",
      };
    }

    // The write is done; the list catches up behind it, and says so itself if it cannot.
    setLoads((count) => count + 1);
    return { saved: true };
  };

  /** Resolves to why it was not deleted, or null once it is. */
  const handleDelete = async (mapping: ProjectMapping): Promise<string | null> => {
    if (!canDelete) return "You do not have permission to delete projects.";
    try {
      if (mapping.globalProjectId) {
        const held = await Promise.all(
          HELD_RECORDS.map(async ({ path, name, mustAnswer }) => {
            try {
              const found = await getDocsFromServer(
                query(collection(db, "projects", mapping.globalProjectId, path), limit(1)),
              );
              return found.empty ? null : name;
            } catch (error) {
              if (mustAnswer) throw error;
              console.warn(`Could not check whether the project holds ${name}:`, error);
              return null;
            }
          }),
        );
        const inUse = held.filter((name): name is string => name !== null);
        if (inUse.length > 0) {
          return `This project still has ${inUse.join(", ")}, which nobody could reach once it is deleted. Set its status to On Hold or Closed instead.`;
        }
      }
      await deleteDoc(doc(db, PM_PROJECT_COLLECTION, mapping.id));
    } catch (error) {
      console.error("Failed to delete the project:", error);
      return "The project could not be deleted. Check your connection and try again.";
    }
    log("Delete Project Mapping", mapping.id, { projectName: mapping.projectName });
    setMappings((current) => current?.filter((other) => other.id !== mapping.id) ?? null);
    toast({ title: "Project deleted", description: mapping.projectName });
    return null;
  };

  // Without the projects a name cannot be checked, and without the global ones there is none to choose.
  const canCreateNow = mappings !== null && globalProjects !== null && !failed.includes("projects");

  const page = (body: ReactNode) => (
    <main className="min-h-[calc(100dvh-4rem)] space-y-4 p-4 sm:p-6">
      <PageHeader
        title="Manage projects"
        icon={Link2}
        breadcrumbs={[
          { label: "Project Management", href: "/project-management" },
          { label: "Settings", href: "/project-management/settings" },
        ]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
        actions={
          canView && canAdd && !isAuthLoading ? (
            <Button type="button" disabled={!canCreateNow} onClick={() => setWizard({ editing: null })}>
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
              New project
            </Button>
          ) : undefined
        }
      />
      {body}
    </main>
  );

  if (!isAuthLoading && !canView) return page(<PmAccessDenied what="manage Project Management projects" />);

  if (isAuthLoading || (mappings === null && !failed.includes("projects"))) {
    return page(
      <div role="status" aria-label="Loading projects" className="space-y-4">
        <Skeleton className="h-[6.75rem] rounded-2xl sm:h-14" />
        <Skeleton className="h-10 rounded-md" />
        <Skeleton className="h-96 rounded-lg" />
      </div>,
    );
  }

  const loadError = failed.length ? (
    <PmLoadError
      message={`The ${NAMES.format(failed.map((source) => SOURCE_NAMES[source]))} could not be loaded. Check your connection and try again.`}
      retrying={isFetching}
      onRetry={() => setLoads((count) => count + 1)}
    />
  ) : null;

  return page(
    <>
      {loadError}
      {mappings ? (
        <ProjectMappingsView
          mappings={mappings}
          globalProjects={globalProjects}
          clients={clients}
          staff={staff}
          loadError={loadError}
          field={field}
          canAdd={canAdd && canCreateNow}
          canEdit={canEdit}
          canDelete={canDelete}
          wizard={wizard}
          onWizardChange={setWizard}
          onSave={handleSave}
          onDelete={handleDelete}
        />
      ) : null}
    </>,
  );
}
