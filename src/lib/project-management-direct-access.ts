/**
 * Screens that live inside a workspace, and the way in for somebody who may use the screen but not
 * the workspace.
 *
 * Project Management is a set of hubs — Supply, Civil, Erection — each holding screens that answer
 * to their own permission. A hub is not a menu: it shows that scope's figures, so it rightly
 * refuses anybody without its own View right (see the note on strict permissions in
 * `permissions.ts`). The consequence was a trap: a tower-line engineer granted **Tower Progress**
 * and nothing else could not reach Tower Progress at all, because the only route to it ran through
 * the Erection hub, which refused them.
 *
 * So the landing screen offers these directly — but only to the people who would otherwise be
 * stuck. A screen listed here appears on `/project-management` when:
 *
 *   - the person has the screen's own View right, and
 *   - every workspace that hosts it is closed to them.
 *
 * If a host is open, the ordinary route exists and the landing stays as it was: this adds a way in,
 * it never duplicates one. It grants nothing either — the screen still answers to its own
 * permission when it opens, and the hub's figures stay behind the hub's own right.
 *
 * Pure — no Firebase, no React — so the rule is tested with `node --experimental-strip-types
 * --test`.
 */

const MODULE = "Project Management";

export interface DirectAccessScreen {
  /** Stable key, which the landing page maps to an icon. */
  key: string;
  title: string;
  /** One line, in the landing page's voice. */
  description: string;
  /** The route, without `?project=`. */
  path: string;
  /** The permission that opens the screen itself. */
  resource: string;
  /** The workspaces it is normally reached through. Listed closed → the screen is offered. */
  hosts: readonly string[];
}

/**
 * The screens worth offering, in the order the work happens.
 *
 * Only screens with a permission of their own are here. A screen gated on its host's right (the
 * Erection work-package register, say) has nothing to offer somebody who lacks that right, and
 * listing it would promise a page that then refuses them.
 *
 * BOQ, MDL, Daily Progress, Documents and Reports are missing on purpose: the landing already has
 * a tile for each, gated on that screen's own permission.
 */
export const PM_DIRECT_ACCESS_SCREENS: readonly DirectAccessScreen[] = [
  {
    key: "tower-progress",
    title: "Tower Progress",
    description: "Tower-wise activities along the line, with their photographic evidence.",
    path: "/project-management/erection/tower-progress",
    resource: `${MODULE}.Tower Progress`,
    hosts: [`${MODULE}.Erection`],
  },
  {
    key: "jmc",
    title: "JMC",
    description: "Joint Measurement Certificates, from measurement through to certification.",
    path: "/project-management/jmc",
    // Reached from either execution hub, so it is only stranded when both are closed.
    resource: `${MODULE}.JMC`,
    hosts: [`${MODULE}.Civil`, `${MODULE}.Erection`],
  },
  {
    key: "survey",
    title: "Survey",
    description: "Verify BOQ quantities at site before anything is ordered.",
    path: "/project-management/survey",
    resource: `${MODULE}.Survey`,
    hosts: [`${MODULE}.Supply`],
  },
  {
    key: "requirement-planner",
    title: "Requirement Planner",
    description: "What must be indented today, and what is already late.",
    path: "/project-management/requirement-planner",
    resource: `${MODULE}.Requirement Planner`,
    hosts: [`${MODULE}.Supply`],
  },
  {
    key: "indent",
    title: "Indent",
    description: "Raise demand against BOQ items.",
    path: "/project-management/indent",
    resource: `${MODULE}.Indent`,
    hosts: [`${MODULE}.Supply`],
  },
  {
    key: "rfq",
    title: "RFQ",
    description: "Request and compare vendor quotations.",
    path: "/project-management/rfq",
    resource: `${MODULE}.RFQ`,
    hosts: [`${MODULE}.Supply`],
  },
  {
    key: "purchase-orders",
    title: "Purchase Orders",
    description: "Commit quantity and rate to a vendor.",
    path: "/project-management/purchase-orders",
    resource: `${MODULE}.Purchase Orders`,
    hosts: [`${MODULE}.Supply`],
  },
  {
    key: "drawing",
    title: "Drawing",
    description: "Drawings issued for manufacture and for site.",
    path: "/project-management/drawing",
    resource: `${MODULE}.Drawing`,
    hosts: [`${MODULE}.Supply`],
  },
  {
    key: "manufacturing-clearance",
    title: "Manufacturing Clearance",
    description: "Clear a vendor to begin production.",
    path: "/project-management/manufacturing-clearance",
    resource: `${MODULE}.Manufacturing Clearance`,
    hosts: [`${MODULE}.Supply`],
  },
  {
    key: "inspections",
    title: "Inspections",
    description: "Offer, inspect and accept material before it is cleared.",
    path: "/project-management/inspections",
    resource: `${MODULE}.Inspections`,
    hosts: [`${MODULE}.Supply`],
  },
  {
    key: "mdcc",
    title: "MDCC",
    description: "Client clearance for inspected material.",
    path: "/project-management/mdcc",
    resource: `${MODULE}.MDCC`,
    hosts: [`${MODULE}.Supply`],
  },
  {
    key: "dispatch-instructions",
    title: "Dispatch Instructions",
    description: "Instruct a vendor to dispatch cleared material.",
    path: "/project-management/dispatch-instructions",
    resource: `${MODULE}.Dispatch Instructions`,
    hosts: [`${MODULE}.Supply`],
  },
  {
    key: "grn",
    title: "GRN",
    description: "Record what arrived at site, and what site accepted.",
    path: "/project-management/grn",
    resource: `${MODULE}.GRN`,
    hosts: [`${MODULE}.Supply`],
  },
  {
    key: "mvac",
    title: "MVAC",
    description: "Joint acceptance of material received at site.",
    path: "/project-management/mvac",
    resource: `${MODULE}.MVAC`,
    hosts: [`${MODULE}.Supply`],
  },
];

/**
 * The screens to offer this person: theirs to use, with every host closed to them.
 *
 * `canView` is the caller's permission check for a View right on a resource — passed in rather
 * than imported so this stays pure and the rule can be tested without an authorisation context.
 */
export function directAccessScreens(
  canView: (resource: string) => boolean,
  screens: readonly DirectAccessScreen[] = PM_DIRECT_ACCESS_SCREENS,
): DirectAccessScreen[] {
  return screens.filter(
    (screen) => canView(screen.resource) && !screen.hosts.some((host) => canView(host)),
  );
}

/**
 * The workspaces and tiles of the full landing page, for the way-in-only page.
 *
 * Somebody without View Module gets the reduced landing page, which has no scope cards and no
 * tiles. Without this list a person granted, say, Erection and Tower Progress was refused
 * outright: Tower Progress is left off the direct list because Erection is open to them, yet the
 * Erection card only renders with View Module. So the reduced page offers each workspace or tile
 * the person may open, beside the screens whose workspaces are all closed.
 *
 * `alsoOpenedBy` lists other rights that open the same screen (the Settings hub opens for any
 * of its pages). `hosts` works as above: Site progress is reached through Daily Progress, so it
 * is offered on its own only to somebody who cannot open Daily Progress.
 */
export interface WorkspaceScreen extends DirectAccessScreen {
  alsoOpenedBy?: readonly string[];
}

export const PM_WORKSPACE_SCREENS: readonly WorkspaceScreen[] = [
  {
    key: "boq",
    title: "BOQ",
    description: "Costing and operational BOQs, with every gate quantity alongside.",
    path: "/project-management/boq",
    resource: `${MODULE}.BOQ`,
    hosts: [],
  },
  {
    key: "mdl",
    title: "Engineering",
    description: "The master drawing list and its approval status.",
    path: "/project-management/mdl",
    resource: `${MODULE}.MDL`,
    hosts: [],
  },
  {
    key: "supply",
    title: "Supply",
    description: "Indent to MVAC: the whole supply chain for this project.",
    path: "/project-management/supply",
    resource: `${MODULE}.Supply`,
    hosts: [],
  },
  {
    key: "civil",
    title: "Civil",
    description: "Civil works, its BOQ lines and measurement.",
    path: "/project-management/civil",
    resource: `${MODULE}.Civil`,
    hosts: [],
  },
  {
    key: "erection",
    title: "Erection",
    description: "Erection works, work packages and tower progress.",
    path: "/project-management/erection",
    resource: `${MODULE}.Erection`,
    hosts: [],
  },
  {
    key: "dpr",
    title: "Daily Progress",
    description: "Projected against actual work, day by day.",
    path: "/project-management/dpr",
    resource: `${MODULE}.DPR`,
    hosts: [],
  },
  {
    key: "site-progress",
    title: "Site progress",
    description: "The daily site entry against your items.",
    path: "/project-management/dpr/site",
    resource: `${MODULE}.Site Progress`,
    hosts: [`${MODULE}.DPR`],
  },
  {
    key: "controls",
    title: "Project Controls",
    description: "Risks, issues, NCR, safety, milestones, baseline and earned value.",
    path: "/project-management/controls",
    resource: `${MODULE}.Project Controls`,
    alsoOpenedBy: [`${MODULE}.Baselines`, `${MODULE}.EVM`],
    hosts: [],
  },
  {
    key: "documents",
    title: "Documents",
    description: "Drawings, certificates and other filed evidence for this project.",
    path: "/project-management/documents",
    resource: `${MODULE}.Documents`,
    hosts: [],
  },
  {
    key: "reports",
    title: "Reports",
    description: "Commercial, engineering, procurement and site-control indicators.",
    path: "/project-management/reports",
    resource: `${MODULE}.Reports`,
    hosts: [],
  },
  {
    key: "settings",
    title: "Settings",
    description: "Projects, clients and the module’s own settings.",
    path: "/project-management/settings",
    resource: `${MODULE}.Settings`,
    alsoOpenedBy: [`${MODULE}.Project Mappings`, `${MODULE}.Clients`, `${MODULE}.Access`],
    hosts: [],
  },
];

/**
 * Everything the way-in-only page should offer: the workspaces this person may open, then the
 * screens stranded inside workspaces they may not.
 */
export function wayInScreens(
  canView: (resource: string) => boolean,
  workspaces: readonly WorkspaceScreen[] = PM_WORKSPACE_SCREENS,
  screens: readonly DirectAccessScreen[] = PM_DIRECT_ACCESS_SCREENS,
): DirectAccessScreen[] {
  const opens = (screen: WorkspaceScreen) =>
    canView(screen.resource) || (screen.alsoOpenedBy ?? []).some((resource) => canView(resource));
  const open = workspaces.filter(
    (screen) => opens(screen) && !screen.hosts.some((host) => canView(host)),
  );
  return [...open, ...directAccessScreens(canView, screens)];
}
