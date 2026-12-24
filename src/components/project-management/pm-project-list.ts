"use client";

/** The company projects Project Management runs, for the settings screens that go through them all. */

import { collection, getDocsFromServer } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { PM_PROJECT_COLLECTION } from "@/lib/project-management-projects";

/** A Project Management project as the pickers offer it: the mapping's name, the global id. */
export interface PmProjectRow {
  /** `projects` doc id: what rights and approvers are kept by. */
  id: string;
  name: string;
  active: boolean;
}

/** One row for each company project, by name: a project mapped twice is still one project. */
export async function readPmProjectList(): Promise<PmProjectRow[]> {
  const mappings = await getDocsFromServer(collection(db, PM_PROJECT_COLLECTION));
  const byId = new Map<string, PmProjectRow>();
  for (const mapping of mappings.docs) {
    const data = mapping.data();
    const id = String(data.globalProjectId ?? "");
    if (!id) continue;
    const active = data.status === "Active";
    const existing = byId.get(id);
    if (!existing || (active && !existing.active)) {
      byId.set(id, { id, name: String(data.projectName || data.globalProjectName || "Unnamed project"), active });
    }
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}
