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
