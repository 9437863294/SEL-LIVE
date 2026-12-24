/**
 * Settings › Checks: what Project Management looks at before a record moves on, and how firmly.
 *
 * Each check is off, a warning, or a stop. They are one document for every project
 * (`projectManagementSettings/checks`); a check nobody has set works at its standard level.
 *
 * Pure (no Firebase, no React), so the rules run under `node --test`.
 */

export const PM_CHECKS_DOC_ID = "checks";

/** Off: says nothing. Warn: says so, and the person may go on. Stop: it cannot be saved. */
export const PM_CHECK_LEVELS = ["off", "warn", "stop"] as const;
export type PmCheckLevel = (typeof PM_CHECK_LEVELS)[number];

export const PM_CHECK_LEVEL_LABELS: Record<PmCheckLevel, string> = { off: "Off", warn: "Warn", stop: "Stop" };

export type PmCheckKey =
  | "submissionBeforeApproval"
  | "ownDrawingApproval"
  | "approvedIndentBeforeBuying"
  | "drawingBeforeClearance"
  | "openPointsBeforeMdcc";

export type PmCheckLevels = Record<PmCheckKey, PmCheckLevel>;

export interface PmCheckText {
  key: PmCheckKey;
  title: string;
  /** What the check looks at. */
  info: string;
  /** What happens at each level. */
  effect: Record<PmCheckLevel, string>;
}

/** The levels until somebody saves others. They hold nobody up who was not held up before. */
export const STANDARD_PM_CHECKS: PmCheckLevels = {
  submissionBeforeApproval: "warn",
  ownDrawingApproval: "off",
  approvedIndentBeforeBuying: "warn",
  drawingBeforeClearance: "warn",
  openPointsBeforeMdcc: "warn",
};

export const PM_CHECK_KEYS = Object.keys(STANDARD_PM_CHECKS) as PmCheckKey[];

export const PM_CHECK_GROUPS: ReadonlyArray<{ title: string; checks: readonly PmCheckText[] }> = [
  {
    title: "Drawings",
    checks: [
      {
        key: "submissionBeforeApproval",
        title: "Submitted before it is approved",
        info: "A drawing counts as submitted once it has a submission date or a file.",
        effect: {
          off: "A drawing can be marked approved at any time.",
          warn: "Whoever approves a drawing that was never submitted is told so, and can go on.",
          stop: "A drawing that was never submitted cannot be approved.",
        },
      },
      {
        key: "ownDrawingApproval",
        title: "Approved by somebody else",
        info: "Whether the person a drawing is assigned to may also mark it approved.",
        effect: {
          off: "The person a drawing is assigned to may approve it.",
          warn: "The person a drawing is assigned to is reminded that it is their own, and can go on.",
          stop: "A drawing is approved by somebody other than the person it is assigned to.",
        },
      },
    ],
  },
  {
    title: "Supply",
    checks: [
      {
        key: "approvedIndentBeforeBuying",
        title: "Indent approved before its RFQ",
        info: "Looks at an indent when its items go on an RFQ. Where indents have no approval stages, one counts as approved once it is submitted. Indents from before approvals existed count as approved. A purchase order made straight from an indent always needs an approved one, whatever is chosen here.",
        effect: {
          off: "Quotes can be asked for items of a draft or submitted indent. New RFQ only counts them.",
          warn: "Whoever raises the RFQ is told which indents are not approved yet, and can go on.",
          stop: "Items of an indent cannot go on an RFQ until the indent is approved.",
        },
      },
      {
        key: "drawingBeforeClearance",
        title: "Drawing approved before clearance",
        info: "Looks at the drawings the Master Drawing List has for a BOQ item when the item is cleared for manufacture. An item with no drawing listed is never held up.",
        effect: {
          off: "Nothing is said about drawings when an item is cleared.",
          warn: "Whoever clears an item is told when its drawing is not approved yet, and can go on.",
          stop: "An item cannot be cleared for manufacture until its drawing is approved.",
        },
      },
      {
        key: "openPointsBeforeMdcc",
        title: "Inspection points closed before an MDCC",
        info: "Counts the critical and major points that are still open on an item's inspection calls. Minor points never hold an MDCC up.",
        effect: {
          off: "Open inspection points are not looked at.",
          warn: "Whoever makes an MDCC is told about open critical and major points, and can go on.",
          stop: "An item with an open critical or major point cannot go on an MDCC.",
        },
      },
    ],
  },
];

export const isPmCheckLevel = (value: unknown): value is PmCheckLevel =>
  (PM_CHECK_LEVELS as readonly unknown[]).includes(value);

/** The stored document as levels; a check that was never saved, or holds something else, is at its standard one. */
export const readPmChecks = (data: Record<string, unknown> | undefined): PmCheckLevels =>
  Object.fromEntries(
    PM_CHECK_KEYS.map((key) => {
      const stored = data?.[key];
      return [key, isPmCheckLevel(stored) ? stored : STANDARD_PM_CHECKS[key]];
    }),
  ) as PmCheckLevels;

/** The checks whose chosen level differs from the saved one. */
export const changedPmChecks = (saved: PmCheckLevels, chosen: Partial<PmCheckLevels>): PmCheckKey[] =>
  PM_CHECK_KEYS.filter((key) => chosen[key] !== undefined && chosen[key] !== saved[key]);

/** Of the checks somebody is about to save, those another person has changed since they were read. */
export const movedPmChecks = (
  changed: readonly PmCheckKey[],
  saved: PmCheckLevels,
  now: PmCheckLevels,
): PmCheckKey[] => changed.filter((key) => now[key] !== saved[key]);
