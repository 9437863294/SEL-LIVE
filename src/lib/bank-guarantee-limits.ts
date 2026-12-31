/** Which bank limit a guarantee counts against, and the guarantees no limit's used amount has in it. */

import { isClosedBg, roundBg, type BankGuarantee } from "@/lib/bank-guarantee";

type Bank = { bankId?: string; bankName?: string };
export type BGLimitRow = Record<string, any> & Bank & { id: string };
type LimitedBG = Pick<BankGuarantee, "id" | "status" | "currentAmount"> &
  Partial<BankGuarantee>;

const plain = (value: unknown) =>
  String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
/** A bank sanctions a limit for the company, whichever of its accounts the limit was entered under. */
export const sameBGBank = (a: Bank, b: Bank) =>
  Boolean(a.bankId && a.bankId === b.bankId) ||
  Boolean(plain(a.bankName) && plain(a.bankName) === plain(b.bankName));

/** Whether a limit kept for one project or beneficiary is for this one. A general one is for all. */
const isFor = (limit: BGLimitRow, bg: Partial<BankGuarantee>) =>
  limit.limitScope === "PROJECT"
    ? limit.projectId === bg.projectId
    : limit.limitScope === "BENEFICIARY"
      ? limit.beneficiaryId === bg.beneficiaryId
      : true;

/** A bank's limits, the one to use first at the head: with money sanctioned, for this project, on this account. */
export function limitsOfBank(
  limits: BGLimitRow[],
  bg: Bank & Partial<BankGuarantee>,
): BGLimitRow[] {
  const rank = (row: BGLimitRow) => [
    isFor(row, bg) ? 1 : 0,
    Number(row.sanctionedAmount || 0) + Number(row.temporaryLimit || 0) > 0 ? 1 : 0,
    ["PROJECT", "BENEFICIARY"].includes(String(row.limitScope)) ? 1 : 0,
    row.bankId === bg.bankId ? 1 : 0,
    Number(row.availableAmount || 0),
  ];
  return limits
    .filter((row) => sameBGBank(row, bg))
    .map((row) => ({ row, by: rank(row) }))
    .sort((a, b) => {
      const at = a.by.findIndex((value, index) => value !== b.by[index]);
      return at < 0 ? 0 : b.by[at] - a.by[at];
    })
    .map(({ row }) => row);
}
/** The limit a guarantee starts on: "" where its bank has none that is for it. */
export function limitForBG(
  limits: BGLimitRow[],
  bg: Bank & Partial<BankGuarantee>,
): string {
  const [first] = limitsOfBank(limits, bg);
  return first && isFor(first, bg) ? first.id : "";
}

/** What a guarantee takes of a limit, in the base currency: as it was counted, or as it would be. */
export const limitShareOf = (bg: LimitedBG) =>
  roundBg(
    Number(bg.currentAmount || 0) *
      Number((bg.bankLimitId ? bg.limitRate : bg.exchangeRate) || 1),
  );
const holdsLimit = (bg: LimitedBG) =>
  !bg.isDeleted && !isClosedBg(bg) && limitShareOf(bg) > 0;

export interface BGLimitGap {
  id: string;
  bankId: string;
  bankName: string;
  bgs: LimitedBG[];
  amount: number;
  /** The limit they are linked to, where only its used amount is short. */
  limit?: BGLimitRow;
}
/**
 * The live guarantees missing from the used amount of the limits. Those linked to no limit, by bank;
 * and, by limit, those linked to one whose used amount is less than they come to. `limits`: every one
 * there is, so a guarantee on a limit since expired is not taken for one without.
 */
export function bgLimitGaps(
  bgs: LimitedBG[],
  limits: BGLimitRow[],
): BGLimitGap[] {
  const byId = new Map(limits.map((row) => [row.id, row]));
  const banks = new Map<string, LimitedBG[]>();
  const linked = new Map<string, LimitedBG[]>();
  for (const bg of bgs.filter(holdsLimit)) {
    const on = bg.bankLimitId && byId.has(bg.bankLimitId) ? bg.bankLimitId : "";
    const [group, key] = on
      ? [linked, on]
      : [banks, plain(bg.bankName) || bg.bankId || ""];
    group.set(key, [...(group.get(key) ?? []), bg]);
  }
  const total = (rows: LimitedBG[]) =>
    roundBg(rows.reduce((sum, bg) => sum + limitShareOf(bg), 0));
  return [
    ...[...banks].map(([key, rows]) => ({
      id: `bank-${key}`,
      bankId: rows[0].bankId || "",
      bankName: rows[0].bankName || "",
      bgs: rows,
      amount: total(rows),
    })),
    ...[...linked].flatMap(([key, rows]) => {
      const limit = byId.get(key)!;
      const short = roundBg(total(rows) - Number(limit.bgUtilizedAmount || 0));
      // Less than one is rounding, not a guarantee left out.
      return short >= 1
        ? [
            {
              id: `limit-${key}`,
              bankId: String(limit.bankId || ""),
              bankName: String(limit.bankName || ""),
              bgs: rows,
              amount: short,
              limit,
            },
          ]
        : [];
    }),
  ].sort((a, b) => b.amount - a.amount);
}
/** What a limit's used amount has beyond the guarantees linked to it: typed in for others. */
export const typedInLimit = (limit: BGLimitRow, bgs: LimitedBG[]) =>
  Math.max(
    0,
    roundBg(
      Number(limit.bgUtilizedAmount || 0) -
        bgs
          .filter((bg) => bg.bankLimitId === limit.id && holdsLimit(bg))
          .reduce((sum, bg) => sum + limitShareOf(bg), 0),
    ),
  );
