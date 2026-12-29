/**
 * How many cards go in each row, so that no row ends in a hole: seven cards at most four across are
 * a row of four and a row of three, and eight at most three across are 3, 3 and 2.
 */
export function cardRows(count: number, most: number): number[] {
  if (count <= 0) return [];
  const rows = Math.ceil(count / most);
  const each = Math.floor(count / rows);
  return Array.from({ length: rows }, (_, row) => each + (row < count % rows ? 1 : 0));
}

/** The number of cards in the row each card is in, card by card. */
export const cardsBeside = (count: number, most: number): number[] => cardRows(count, most).flatMap((size) => Array.from({ length: size }, () => size));
