/**
 * The open project as the BOQ screens need it: Project Management's own record of it, and the company
 * project its lines, orders and measurements sit under.
 *
 * Read from the server, and a failed read is thrown on: taken for "no such project", it used to send
 * people back to choose the project they already had open.
 */

import { doc, getDocFromServer } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { PM_PROJECT_COLLECTION } from "@/lib/project-management-projects";

/** A refusal in words for the person; anything else thrown is a failure to report as such. */
export class BoqRefusal extends Error {}

export interface BoqProject {
  /** The `?project=` of every Project Management link. */
  mappingId: string;
  globalProjectId: string;
  globalProjectName: string;
  /** What Project Management calls it. */
  name: string;
}

export async function readBoqProject(mappingId: string): Promise<BoqProject> {
  const mapping = (await getDocFromServer(doc(db, PM_PROJECT_COLLECTION, mappingId))).data();
  if (!mapping) {
    throw new BoqRefusal("This project is no longer in Project Management. Go back and choose it again.");
  }
  const globalProjectId = String(mapping.globalProjectId ?? "");
  if (!globalProjectId) {
    throw new BoqRefusal(
      "This project is not linked to a company project yet. Link it in Project Management › Settings › Projects.",
    );
  }
  const globalProjectName = String(mapping.globalProjectName ?? "");
  return {
    mappingId,
    globalProjectId,
    globalProjectName,
    name: String(mapping.projectName ?? "") || globalProjectName,
  };
}
