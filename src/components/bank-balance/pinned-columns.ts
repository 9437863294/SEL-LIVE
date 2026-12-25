/**
 * Columns held at the right edge of a wide register, so the amount and the row's actions stay in
 * view while the columns between scroll beneath them. Give the table `PINNED_TABLE` and each row a
 * tint: a pinned cell has to be opaque, so it paints the card and then the row's own tint
 * (`--row-tint`) over it, and looks like the rest of the row at rest and under the mouse.
 */

const PINNED =
  'sticky z-[5] bg-card bg-[linear-gradient(var(--row-tint,transparent),var(--row-tint,transparent))] text-right';
/** The line on the left of the first pinned column. */
const EDGE = 'before:absolute before:inset-y-0 before:left-0 before:w-px before:bg-border';

/** The last column when it holds one icon button: 56px, which `PINNED_AMOUNT` stands beside. */
export const PINNED_ICON_ACTION = `${PINNED} right-0 w-14 min-w-14`;
/** The amount, just left of `PINNED_ICON_ACTION`. */
export const PINNED_AMOUNT = `${PINNED} ${EDGE} right-14 whitespace-nowrap`;
/** A last column of several buttons, pinned on its own. */
export const PINNED_ACTIONS = `${PINNED} ${EDGE} right-0`;
/** For the headings of pinned columns in a `DataList`: above both the rows and the other headings. */
export const PINNED_HEAD = 'z-20 bg-slate-100';

/** Cell borders in place of row borders: collapsed ones do not travel with a pinned cell. */
export const PINNED_TABLE = 'border-separate border-spacing-0';
/** The same for a `DataList`, with narrower cells. */
export const PINNED_LIST = `${PINNED_TABLE} [&_td]:px-2 [&_th]:px-2 [&_tbody>tr:not(:last-child)>td]:border-b`;
/** A `DataList` row's tints: under the mouse, and the company's striped rows. */
export const PINNED_LIST_ROW =
  "hover:[--row-tint:#f8fafc] dark:hover:[--row-tint:hsl(var(--dc-100))] [html[data-table-striped='true']_&:nth-child(even):not(:hover)]:[--row-tint:hsl(var(--muted)/0.45)]";
