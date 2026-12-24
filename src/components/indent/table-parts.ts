/** Classes the indent, RFQ and planner registers share for their filters and tables. */

/** A filter's picker. A long choice is cut short, rather than squeezing out the arrow beside it. */
export const FILTER_SELECT = "text-left sm:max-w-[14rem] [&>span]:truncate [&>svg]:shrink-0";

/** A link in a cell. On a phone it can be touched over 36px, without making the card taller. */
export const CELL_LINK =
  "-my-2 inline-block py-2 text-primary underline-offset-2 hover:underline sm:my-0 sm:py-0";

/**
 * An opened row. Its cell is as wide as the whole table, so the details would run out of view along
 * with the columns that do not fit. `ROW_DETAILS` keeps them at the left edge and as wide as the
 * part of the table that can be seen, which it measures on the list around it: that list has to
 * carry `ROW_DETAILS_FRAME`.
 */
export const ROW_DETAILS_FRAME = "sm:[container-type:inline-size]";
export const ROW_DETAILS = "space-y-3 whitespace-normal sm:sticky sm:left-0 sm:w-[100cqw] sm:p-3";

/**
 * The actions of a row, kept in view at the right edge while a wide table scrolls beneath them:
 * beside the module's sidebar these tables rarely fit a laptop screen whole.
 *
 * The line on its left is a pseudo-element because the collapsed borders of a table neither travel
 * with a pinned cell nor let it have a shadow. The gradient is the tint of the heading row; its
 * variable is only set inside that row, so the same classes leave the cells below plain.
 */
export const ACTIONS_COLUMN =
  "sticky right-0 z-10 bg-card text-right before:absolute before:inset-y-0 before:left-0 before:w-px before:bg-border [background-image:linear-gradient(var(--table-header-bg,transparent),var(--table-header-bg,transparent))]";
