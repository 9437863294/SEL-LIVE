/**
 * Which pages of the guide a person may open. Runs on both sides: the server cuts the guide down to
 * the person's own pages before Claude reads it, and the browser searches and links only those.
 */

import { candidateResourcesFor } from '../permission-aliases.ts';
import { permissionModules } from '../permissions.ts';
import { APP_GUIDE, type GuideModule, type GuidePage, type GuideRule } from './catalogue.ts';

/** Resource → actions held, as `AuthProvider` and `authenticateAccess` resolve them. */
export type HeldPermissions = Readonly<Record<string, readonly string[]>>;

/**
 * Resources a person can hold for one project or department only ("Project Management.BOQ.<project
 * id>"). Holding one on any project is a way in: the page then offers just those projects.
 */
const SCOPED = ['Project Management', 'Subcontractors Management', 'Store & Stock Management.Projects', 'Billing Recon.MVAC', 'Expenses.Departments'];

const isScoped = (resource: string) => SCOPED.some((root) => resource === root || resource.startsWith(`${root}.`));

/** The permission catalogue's own names directly under a resource, which are not project ids. */
function namesUnder(resource: string): ReadonlySet<string> {
  let node: unknown = permissionModules;
  for (const part of resource.split('.')) {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return new Set();
    node = (node as Record<string, unknown>)[part];
  }
  return new Set(node && typeof node === 'object' && !Array.isArray(node) ? Object.keys(node) : []);
}

function holds(held: HeldPermissions, resource: string, action: string): boolean {
  const has = (key: string) => {
    const actions = held[key];
    return Array.isArray(actions) && (action === '*' ? actions.length > 0 : actions.includes(action));
  };
  if (candidateResourcesFor(resource).some(has)) return true;
  if (!isScoped(resource)) return false;
  const prefix = `${resource}.`;
  const names = namesUnder(resource);
  return Object.keys(held).some((key) => key.startsWith(prefix) && !names.has(key.slice(prefix.length).split('.')[0]!) && has(key));
}

/** A rule as the resource and action it asks for. */
export function parseGuideRule(moduleKey: string, rule: GuideRule): { resource: string; action: string } {
  const split = rule.lastIndexOf(':');
  const name = rule.slice(0, split);
  return { resource: name.startsWith('=') ? name.slice(1) : `${moduleKey}.${name}`, action: rule.slice(split + 1) };
}

const holdsRule = (held: HeldPermissions, moduleKey: string, rule: GuideRule) => {
  const { resource, action } = parseGuideRule(moduleKey, rule);
  return holds(held, resource, action);
};

export function canOpenGuideModule(held: HeldPermissions, module: GuideModule): boolean {
  if (module.entry === 'everyone') return true;
  if (module.entry === 'view') return holds(held, module.key, 'View Module');
  if (module.entry === 'any') {
    return Object.keys(held).some((key) => (key === module.key || key.startsWith(`${module.key}.`)) && (held[key]?.length ?? 0) > 0);
  }
  return module.entry.some((rule) => holdsRule(held, module.key, rule));
}

export function canOpenGuidePage(held: HeldPermissions, module: GuideModule, page: GuidePage): boolean {
  if (!canOpenGuideModule(held, module)) return false;
  return page.open.length === 0 || page.open.some((rule) => holdsRule(held, module.key, rule));
}

/** The guide split into what this person may open and what they may not. */
export function guideFor(held: HeldPermissions, guide: readonly GuideModule[] = APP_GUIDE): { open: GuideModule[]; locked: GuideModule[] } {
  const open: GuideModule[] = [];
  const locked: GuideModule[] = [];
  for (const area of guide) {
    const mine = area.pages.filter((page) => canOpenGuidePage(held, area, page));
    const others = area.pages.filter((page) => !mine.includes(page));
    if (mine.length) open.push({ ...area, pages: mine });
    if (others.length) locked.push({ ...area, pages: others });
  }
  return { open, locked };
}

/** A page as a link: what the answer's cards and the search results show. */
export interface GuideLink {
  id: string;
  href: string;
  title: string;
  module: string;
  about: string;
  /** `record`: one record a lookup found, not a page of the guide. */
  kind: GuidePage['kind'] | 'record';
  pick?: 'project';
}

export const guideLink = (module: GuideModule, page: GuidePage): GuideLink => ({
  id: page.id,
  href: page.href,
  title: page.title,
  module: module.name,
  about: page.about,
  kind: page.kind,
  ...(page.pick ? { pick: page.pick } : {}),
});

/* ── Finding a page by its words ─────────────────────────────────────────────────────────────── */

/** Words people type that say nothing about which page they want. */
const NOISE = new Set(['a', 'an', 'the', 'of', 'to', 'in', 'on', 'for', 'and', 'or', 'is', 'are', 'i', 'my', 'me', 'we', 'can', 'do', 'does', 'how', 'where', 'what', 'which', 'who', 'find', 'see', 'get', 'show', 'open', 'page', 'module', 'want', 'need', 'from', 'with', 'it', 'be', 'will', 'please', 'ka', 'ki', 'ke', 'hai', 'kahan', 'kaise', 'mein', 'me']);

/** What people call things here, and the words the guide uses. */
const ALSO: Readonly<Record<string, readonly string[]>> = {
  fd: ['fixed', 'deposit'], bg: ['guarantee'], lc: ['letter', 'credit'], dp: ['drawing', 'power'], po: ['purchase'], pos: ['purchase'],
  leave: ['leave'], payslip: ['salary'], bill: ['bills'], cheque: ['cheques'], check: ['cheque'], car: ['vehicle'], emi: ['emis'], ta: ['travel'],
  petrol: ['fuel'], diesel: ['fuel'], password: ['profile'], permission: ['access'], rights: ['access'], ageing: ['aging'], aging: ['ageing'],
  stock: ['inventory'], tour: ['travel'], trip: ['trips'], vacancy: ['positions'], resume: ['candidate'], cv: ['candidate'],
};

const wordsOf = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean);

/** How well one word matches a list of words: whole, then the start of a word (from three letters). */
const match = (word: string, words: readonly string[]) =>
  words.includes(word) ? 1 : word.length >= 3 && words.some((other) => other.startsWith(word) || (other.length >= 4 && word.startsWith(other))) ? 0.6 : 0;

/**
 * Pages matching what was typed, best first, from the modules given (pass `guideFor(...).open`).
 * Every meaningful word has to be found somewhere in the page, so two words narrow the result.
 */
export function searchGuide(modules: readonly GuideModule[], query: string, limit = 6): GuideLink[] {
  const words = wordsOf(query).filter((word) => !NOISE.has(word));
  if (!words.length) return [];
  const found: { link: GuideLink; score: number }[] = [];
  for (const area of modules) {
    const moduleWords = wordsOf(area.name);
    for (const page of area.pages) {
      const titleWords = wordsOf(page.title);
      const aboutWords = [...wordsOf(page.about), page.kind];
      let score = 0;
      for (const word of words) {
        const tries = [word, ...(ALSO[word] ?? [])];
        const best = Math.max(...tries.map((w) => Math.max(match(w, titleWords) * 5, match(w, moduleWords) * 3, match(w, aboutWords) * 1.5)));
        if (best === 0) { score = 0; break; }
        score += best;
      }
      if (score > 0) found.push({ link: guideLink(area, page), score });
    }
  }
  return found.sort((a, b) => b.score - a.score).slice(0, limit).map((entry) => entry.link);
}
