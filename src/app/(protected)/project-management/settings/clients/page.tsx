"use client";

/**
 * Settings › Clients — the container: permissions, Field Control, the Firestore reads and writes,
 * and every rule once more before a write (all in `project-management-settings-clients.ts`). The
 * screen itself is `ClientsView`, which only renders and calls back.
 */

import { useEffect, useState, type ReactNode } from "react";
import { Building2, Plus } from "lucide-react";
import {
  collection,
  deleteDoc,
  doc,
  getDocsFromServer,
  limit,
  query,
  serverTimestamp,
  where,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { addDoc, writeBatch } from "@/lib/firestore-safe-writes";
import { logUserActivity } from "@/lib/activity-logger";
import { diffRecords } from "@/lib/audit/audit-diff";
import { useAuth } from "@/components/auth/AuthProvider";
import type { ClientSaveResult } from "@/components/project-management/client-dialog";
import { ClientsView, type ClientTarget } from "@/components/project-management/clients-view";
import { PmAccessDenied, PmLoadError } from "@/components/project-management/pm-page-states";
import { useFieldControl } from "@/components/project-management/use-field-control";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useToast } from "@/hooks/use-toast";
import {
  clientChanges,
  clientForLog,
  clientFormProblems,
  clientWithSameGstin,
  firstClientProblem,
  isNewGstin,
  newClientRecord,
  type ClientForm,
  type ClientRecord,
} from "@/lib/project-management-settings-clients";

const COLLECTION_NAME = "clients";
const PERMISSION_RESOURCE = "Project Management.Clients";
/** Firestore takes 500 writes in one go; this leaves room for the client's own. */
const PROJECTS_PER_SAVE = 400;

/** Every client, as the server has it now. */
const readClients = async (): Promise<ClientRecord[]> => {
  const snapshot = await getDocsFromServer(collection(db, COLLECTION_NAME));
  return snapshot.docs.map((clientDoc) => ({ ...clientDoc.data(), id: clientDoc.id }) as ClientRecord);
};

/** The company projects linked to a client. Each keeps a copy of its name, which other modules show. */
const projectsOf = (clientId: string) => query(collection(db, "projects"), where("clientId", "==", clientId));

export default function ClientMasterPage() {
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const { user } = useAuth();
  const { toast } = useToast();
  const back = useBackNavigation("/project-management/settings", { fallbackLabel: "Back to Settings" });
  const { field: setting } = useFieldControl("clientMaster");

  /** Null until read once; a later read that fails leaves what was read before. */
  const [clients, setClients] = useState<ClientRecord[] | null>(null);
  const [hasFailed, setHasFailed] = useState(false);
  const [isFetching, setIsFetching] = useState(true);
  const [loads, setLoads] = useState(0);
  const [target, setTarget] = useState<ClientTarget>(null);

  const canView = can("View", PERMISSION_RESOURCE);
  const canAdd = can("Add", PERMISSION_RESOURCE);
  const canEdit = can("Edit", PERMISSION_RESOURCE);
  const canDelete = can("Delete", PERMISSION_RESOURCE);

  useEffect(() => {
    if (isAuthLoading || !canView) return;
    let isStale = false;
    const load = async () => {
      setIsFetching(true);
      try {
        const read = await readClients();
        if (isStale) return;
        setClients(read);
        setHasFailed(false);
      } catch (error) {
        if (isStale) return;
        console.error("Failed to load the clients:", error);
        setHasFailed(true);
      }
      setIsFetching(false);
    };
    void load();
    return () => {
      isStale = true;
    };
  }, [canView, isAuthLoading, loads]);

  const log = (action: string, recordId: string, clientName: string, details: Record<string, unknown> = {}) => {
    if (!user) return;
    void logUserActivity({
      userId: user.id,
      userName: user.name,
      userEmail: user.email,
      module: "Project Management",
      action,
      recordId,
      recordRef: clientName,
      details: { clientName, ...details },
    });
  };

  /** Every rule, then the write. What was typed stays in the form unless this says it was saved. */
  const handleSave = async (
    form: ClientForm,
    editing: ClientRecord | null,
    sharesWith: string | null,
  ): Promise<ClientSaveResult> => {
    if (editing ? !canEdit : !canAdd) {
      return { saved: false, message: `You do not have permission to ${editing ? "change" : "add"} clients.` };
    }
    const name = form.name.trim();
    let renamed: string[] = [];

    try {
      // Read again: somebody else may have added the same client since the page opened.
      const current = await readClients();
      setClients(current);
      const stored = editing ? current.find((client) => client.id === editing.id) : null;
      if (stored === undefined) {
        return { saved: false, message: "This client has been deleted by somebody else, so it cannot be saved." };
      }
      const problem = firstClientProblem(clientFormProblems({ form, editing, clients: current, setting }));
      if (problem) return { saved: false, ...problem };
      const twin = isNewGstin(form, editing) ? clientWithSameGstin(form, editing, current) : undefined;
      if (twin && twin.id !== sharesWith) {
        return {
          saved: false,
          field: "gstin",
          message: `“${twin.name}” has just been saved with this GSTIN. Check that it is not the same client, then save again.`,
        };
      }

      // An id for a contact the client did not have; nothing is written to get one.
      const contactId = doc(collection(db, COLLECTION_NAME)).id;
      if (editing && stored) {
        const changes = clientChanges({ form, opened: editing, current: stored, contactId });
        const linked = "name" in changes ? (await getDocsFromServer(projectsOf(editing.id))).docs : [];
        const outdated = linked.filter((project) => project.data().clientName !== name);
        let batch = writeBatch(db);
        batch.update(doc(db, COLLECTION_NAME, editing.id), { ...changes, updatedAt: serverTimestamp() });
        for (const [index, project] of outdated.entries()) {
          if (index > 0 && index % PROJECTS_PER_SAVE === 0) {
            await batch.commit();
            batch = writeBatch(db);
          }
          batch.update(project.ref, { clientName: name });
        }
        await batch.commit();
        renamed = outdated.map((project) => String(project.data().projectName || "Unnamed project"));
        log("Update Client", editing.id, name, {
          changes: diffRecords(clientForLog({ ...stored }), clientForLog(changes)),
          ...(renamed.length ? { projects: renamed } : {}),
        });
      } else {
        const added = await addDoc(collection(db, COLLECTION_NAME), {
          ...newClientRecord(form, contactId),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        log("Create Client", added.id, name);
      }
    } catch (error) {
      console.error("Failed to save the client:", error);
      return {
        saved: false,
        message: "The client could not be saved. Nothing you typed is lost: check your connection and try again.",
      };
    }

    const count = renamed.length;
    toast({
      title: editing ? "Client saved" : "Client created",
      description: count
        ? `${name}, also renamed on ${count.toLocaleString("en-IN")} ${count === 1 ? "project" : "projects"}`
        : name,
    });
    // The write is done; the list catches up behind it, and says so itself if it cannot.
    setLoads((count) => count + 1);
    return { saved: true };
  };

  /** Resolves to why it was not deleted, or null once it is. */
  const handleDelete = async (client: ClientRecord): Promise<string | null> => {
    if (!canDelete) return "You do not have permission to delete clients.";
    try {
      // A client a project is linked to must not quietly become unreachable.
      const linked = await getDocsFromServer(query(projectsOf(client.id), limit(4)));
      if (!linked.empty) {
        const names = linked.docs.slice(0, 3).map((project) => String(project.data().projectName || "an unnamed project"));
        const more = linked.size > 3 ? " and more" : "";
        return `This client is still linked to ${names.join(", ")}${more}, so it cannot be deleted. Set it to Inactive instead.`;
      }
      await deleteDoc(doc(db, COLLECTION_NAME, client.id));
    } catch (error) {
      console.error("Failed to delete the client:", error);
      return "The client could not be deleted. Check your connection and try again.";
    }
    log("Delete Client", client.id, client.name);
    setClients((current) => current?.filter((other) => other.id !== client.id) ?? null);
    toast({ title: "Client deleted", description: client.name });
    return null;
  };

  // Without the clients there is no telling whether a name is already taken.
  const canCreateNow = canAdd && clients !== null;

  const page = (body: ReactNode) => (
    <main className="min-h-[calc(100dvh-4rem)] space-y-4 p-4 sm:p-6">
      <PageHeader
        title="Clients"
        icon={Building2}
        breadcrumbs={[
          { label: "Project Management", href: "/project-management" },
          { label: "Settings", href: "/project-management/settings" },
        ]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
        actions={
          canView && canAdd && !isAuthLoading ? (
            <Button type="button" disabled={!canCreateNow} onClick={() => setTarget({ editing: null })}>
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
              New client
            </Button>
          ) : undefined
        }
      />
      {body}
    </main>
  );

  if (!isAuthLoading && !canView) return page(<PmAccessDenied what="view clients" />);

  if (isAuthLoading || (clients === null && !hasFailed)) {
    return page(
      <div role="status" aria-label="Loading clients" className="space-y-4">
        <Skeleton className="h-10 rounded-md" />
        <Skeleton className="h-96 rounded-lg" />
      </div>,
    );
  }

  return page(
    <>
      {hasFailed ? (
        <PmLoadError
          message="The clients could not be loaded. Check your connection and try again."
          retrying={isFetching}
          onRetry={() => setLoads((count) => count + 1)}
        />
      ) : null}
      {clients ? (
        <ClientsView
          clients={clients}
          setting={setting}
          canAdd={canCreateNow}
          canEdit={canEdit}
          canDelete={canDelete}
          target={target}
          onTargetChange={setTarget}
          onSave={handleSave}
          onDelete={handleDelete}
        />
      ) : null}
    </>,
  );
}
