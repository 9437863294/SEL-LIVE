/**
 * Which stored records belong to one project.
 *
 * Most registers keep the id of the project (`projects`). Some rows carry only its name (an imported
 * bank guarantee, an old vehicle), and some an id from an older list that no longer exists: for those
 * the name decides. An id that is another project's always wins over a name that looks like this one.
 *
 * Pure: no Firebase import, so the rules are tested under Node.
 */

import { normaliseProjectName } from '../employee-projects/links.ts';

/** What greytHR calls the project: the values of the category that says where an employee works. */
export interface ProjectDivision {
  /** The greytHR category in use ("Project Division"). */
  category: string;
  /** Category document ids: a fleet trip's `projectId` is one of these. */
  ids: readonly string[];
  /** The values themselves, as they stand on an employee. */
  names: readonly string[];
  /** False when nobody has linked them on Employee › Category and only the name matched. */
  confirmed: boolean;
}

export interface ProjectRef {
  id: string;
  name: string;
  /** Every name it goes by: the company's list, and Project Management's own. */
  names: readonly string[];
  /** The ids of all company projects. */
  knownIds: ReadonlySet<string>;
  division: ProjectDivision;
}

export function belongsTo(project: Pick<ProjectRef, 'id' | 'names' | 'knownIds'>, id: unknown, name: unknown): boolean {
  const stored = typeof id === 'string' ? id.trim() : '';
  if (stored === project.id) return true;
  if (stored && project.knownIds.has(stored)) return false;
  const named = normaliseProjectName(name);
  return named !== '' && project.names.some((own) => normaliseProjectName(own) === named);
}

export interface DivisionOption {
  id: string;
  name: string;
  linkedProjectIds: readonly string[];
}

/**
 * The greytHR values that mean this project: those linked to it, else those not linked to anything
 * whose name is plainly the same. The second kind is only counted here, never saved as a link.
 */
export function divisionOf(project: { id: string; names: readonly string[]; code?: string | null }, options: readonly DivisionOption[], category: string): ProjectDivision {
  const linked = options.filter((option) => option.linkedProjectIds.includes(project.id));
  const known = new Set([...project.names, project.code ?? ''].map(normaliseProjectName).filter(Boolean));
  const chosen = linked.length ? linked : options.filter((option) => option.linkedProjectIds.length === 0 && known.has(normaliseProjectName(option.name)));
  return { category, ids: chosen.map((option) => option.id), names: chosen.map((option) => option.name), confirmed: linked.length > 0 };
}
