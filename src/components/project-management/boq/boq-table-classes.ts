/** Column classes the BOQ registers share, for `PmDataList`. They apply to the table, not to a phone's cards. */

/** Figures: a value stays on one line, a long heading may take two or three. */
export const FIGURE_COLUMN = "whitespace-nowrap tabular-nums [th&]:whitespace-normal";

/** What names the row: takes the room the other columns leave and cuts what does not fit it. */
export const NAME_COLUMN = "w-full min-w-48 max-w-0";

/** The first column, where it says which row this is: it stays in sight while a wide table is scrolled sideways. */
export const HELD_COLUMN =
  "sm:sticky sm:left-0 [td&]:z-[1] [td&]:bg-card [td&]:shadow-[inset_-1px_0_0_hsl(var(--border))] [th&]:z-20";
