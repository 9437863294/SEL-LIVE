/**
 * Return on investment of one project, month by month, after the interest on the bank's money in it.
 *
 * "Invested" is what was paid for the project out of the bank's Cash Credit accounts, never anybody's
 * own capital (the user, 2026-12-31: "invest means my bank cc spend not the personal capital"). What
 * the client pays brings it down, and until then it bears interest, as Bank Balance counts it: each
 * day's closing amount at that day's rate.
 *
 * Which accounts, at whose rate, and how a month is counted are the module's settings
 * (`roi-settings.ts`); this only works them out.
 *
 * Pure: no Firebase, no React.
 */

export interface DayAmount {
  /** 'YYYY-MM-DD', or '' where the record has no date: it then counts as of today, and bears no interest for the past. */
  date: string;
  amount: number;
}

export interface RoiPayment extends DayAmount {
  /** The Cash Credit account it was paid from; `other` for a current account; `unknown` where no bank entry says. */
  from: { cc: string } | 'other' | 'unknown';
}

export interface RoiReceipt extends DayAmount {
  /** It was credited to a Cash Credit account. */
  isToCc: boolean;
}

/** A Cash Credit account and the bank's rates for it, % a year, as Bank Balance › Interest Rate has them. */
export interface CcAccount {
  id: string;
  name: string;
  rates: { from: string; to: string | null; pct: number }[];
}

export type RatePer = 'month' | 'year';

export interface RoiRules {
  /** Whether interest is counted at all. */
  charge: boolean;
  /** The Cash Credit accounts that count. Empty: every one. */
  accounts: string[];
  /** A payment with no bank account on record: left without interest, or taken as paid from Cash Credit. */
  unknown: 'leave' | 'cc';
  /** The receipts that bring the money down: every one from the client, or those credited to a Cash Credit account. */
  lowers: 'all' | 'cc';
  /** The bank's own rate for each account, or the rates below. */
  rateFrom: 'bank' | 'own';
  /** The rate from each month on ('YYYY-MM'); '' is from the beginning. */
  rates: { from: string; pct: number }[];
  ratePer: RatePer;
  /** When interest is added to the money it is counted on. A bank debits it to the account every month. */
  adding: 'never' | 'month' | 'year';
  /** What a month's interest is counted on: each day's amount, the amount it opened with, or its highest. */
  count: 'days' | 'opening' | 'highest';
  /** What the return is a percentage of. */
  against: 'spent' | 'cost' | 'invested';
}

export const DEFAULT_ROI_RULES: RoiRules = { charge: true, accounts: [], unknown: 'leave', lowers: 'all', rateFrom: 'bank', rates: [], ratePer: 'month', adding: 'month', count: 'days', against: 'spent' };

export interface RoiMonth {
  month: string;
  received: number;
  spent: number;
  /** Of `spent`, what was paid from Cash Credit. */
  ccSpent: number;
  /** What receipts brought the Cash Credit money down by. */
  paidBack: number;
  /** Cash Credit money in the project at the end of the month, with the interest added to it so far. */
  balance: number;
  /** The rate charged, per cent `ratePer`: the average by amount where `isMixed`. Null where nothing was charged. */
  ratePct: number | null;
  isMixed: boolean;
  interest: number;
  interestSoFar: number;
  /** The return to the end of the month, after interest, as a percentage. */
  roiPct: number | null;
}

export interface RoiStatement {
  months: RoiMonth[];
  received: number;
  spent: number;
  /** Received less spent. */
  net: number;
  /** Paid from the Cash Credit accounts that count, in all. */
  ccSpent: number;
  /** Paid with no bank account on record. */
  unknownSpent: number;
  /** Interest is switched on. */
  isCharged: boolean;
  ratePer: RatePer;
  /** The accounts that lent money on days for which no rate is recorded, so their interest is short. */
  unrated: string[];
  interest: number;
  /** Received less spent and interest. */
  after: number;
  /** Cash Credit money in the project now, and the most there ever was. */
  balance: number;
  most: number;
  /** What each Cash Credit account paid for the project. */
  accounts: { name: string; spent: number; interest: number }[];
  roiBefore: number | null;
  roiAfter: number | null;
  /** `roiAfter` spread evenly over the months since the first movement. */
  roiAMonth: number | null;
  /** Still to be received before the project has paid for itself and the interest. */
  toBreakEven: number;
}

export const NO_ACCOUNT = 'No account on record';

const round = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100 || 0;
const percentOf = (part: number, whole: number): number | null => (whole > 0 ? Math.round((part / whole) * 1000) / 10 || 0 : null);
const total = (rows: readonly DayAmount[]): number => round(rows.reduce((so, row) => so + row.amount, 0));

const monthOf = (date: string): string => date.slice(0, 7);
const daysIn = (month: string): number => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
const nextMonth = (month: string): string => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1)).toISOString().slice(0, 7);

/** The rate set here for one month. Null before the first one begins, and while none is set. */
export function rateIn(rules: Pick<RoiRules, 'rates'>, month: string): number | null {
  const begun = rules.rates.filter((rate) => rate.from <= month).sort((a, b) => a.from.localeCompare(b.from));
  return begun.at(-1)?.pct ?? null;
}

/** The bank's rate for an account on a day, as Bank Balance reads it: the latest that has begun and not ended. */
export function bankRateOn(account: Pick<CcAccount, 'rates'>, date: string): number | null {
  const inForce = account.rates.filter((rate) => rate.from && rate.from <= date && (!rate.to || rate.to >= date)).sort((a, b) => a.from.localeCompare(b.from));
  return inForce.at(-1)?.pct || null;
}

/** Money one account paid on one day, until receipts have paid it back. The oldest is paid back first. */
interface Pot {
  /** Null for a payment with no account on record. */
  account: CcAccount | null;
  money: number;
  /** Interest that has been added to it and bears interest itself. */
  added: number;
  /** Interest counted and not added yet. */
  waiting: number;
}

export interface RoiMoney {
  receipts: readonly RoiReceipt[];
  payments: readonly RoiPayment[];
  accounts: readonly CcAccount[];
  /** The totals the modules show. What the dated rows do not reach is counted as of today. */
  received?: number;
  spent?: number;
}

export function roiStatement(money: RoiMoney, rules: RoiRules, today: string): RoiStatement {
  /** What is missing from the dated rows is money that has moved: it counts from today. */
  const whole = <Row extends DayAmount>(rows: readonly Row[], sum: number | undefined, rest: Omit<Row, 'date' | 'amount'>): Row[] => {
    const kept = rows.map((row) => ({ ...row, date: row.date || today }));
    const missing = sum === undefined ? 0 : round(sum - total(kept));
    return missing ? [...kept, { ...rest, date: today, amount: missing } as Row] : kept;
  };
  const receipts = whole(money.receipts, money.received, { isToCc: false });
  const payments = whole(money.payments, money.spent, { from: 'unknown' as const });

  const counted = money.accounts.filter((account) => !rules.accounts.length || rules.accounts.includes(account.id));
  const byId = new Map(counted.map((account) => [account.id, account]));
  /** The Cash Credit account behind a payment; null for one taken as Cash Credit without an account; undefined for the rest. */
  const lentBy = ({ from }: RoiPayment): CcAccount | null | undefined => (from === 'unknown' ? (rules.unknown === 'cc' ? null : undefined) : from === 'other' ? undefined : byId.get(from.cc));

  type Flow = { amount: number; account: CcAccount | null } | { amount: number; account?: undefined };
  const byDay = new Map<string, Flow[]>();
  const put = (date: string, flow: Flow) => {
    // A cheque or receipt dated ahead is in the totals already, and has not moved the bank's money yet.
    if (date <= today) byDay.set(date, [...(byDay.get(date) ?? []), flow]);
  };
  for (const payment of payments) {
    const account = lentBy(payment);
    if (account !== undefined) put(payment.date, { amount: payment.amount, account });
  }
  for (const receipt of receipts) if (rules.lowers === 'all' || receipt.isToCc) put(receipt.date, { amount: receipt.amount });

  /** By month; what is dated ahead shows in the month now running, where the totals have it. */
  const inMonth = (rows: readonly DayAmount[]) => {
    const found = new Map<string, number>();
    for (const row of rows) {
      const month = monthOf(row.date > today ? today : row.date);
      found.set(month, (found.get(month) ?? 0) + row.amount);
    }
    return (month: string) => round(found.get(month) ?? 0);
  };
  const receivedIn = inMonth(receipts);
  const spentIn = inMonth(payments);
  const lent = payments.filter((payment) => lentBy(payment) !== undefined);
  const lentIn = inMonth(lent);

  let pots: Pot[] = [];
  /** Received before there was Cash Credit money to pay back: it goes against what is paid next. */
  let ahead = 0;
  let paidBack = 0;
  const receive = (amount: number) => {
    let left = amount;
    // Interest not added yet is not owed yet, and is left alone.
    for (const part of ['money', 'added'] as const) {
      for (const pot of pots) {
        const taken = Math.min(left, pot[part]);
        pot[part] -= taken;
        left -= taken;
      }
    }
    paidBack += amount - left;
    ahead += left;
  };
  const move = (flow: Flow) => {
    if (flow.account === undefined) {
      // A receipt taken back (a credit note) is money the project needs again.
      if (flow.amount >= 0) receive(flow.amount);
      else ahead += flow.amount;
      return;
    }
    const covered = Math.min(Math.max(ahead, 0), flow.amount);
    ahead -= covered;
    paidBack += covered;
    if (flow.amount > covered) pots.push({ account: flow.account, money: flow.amount - covered, added: 0, waiting: 0 });
  };
  const owed = (pot: Pot): number => pot.money + pot.added;
  const inProject = () => pots.reduce((so, pot) => so + owed(pot), 0);

  /** The rate on a pot, % per `per`, or null where none is recorded. One without an account is at the average of the accounts that count. */
  const isBank = rules.rateFrom === 'bank';
  const per: RatePer = isBank ? 'year' : rules.ratePer;
  const rateOf = (pot: Pot, date: string): number | null => {
    if (!isBank) return rateIn(rules, monthOf(date));
    if (pot.account) return bankRateOn(pot.account, date);
    const known = counted.flatMap((account) => bankRateOn(account, date) ?? []);
    return known.length ? known.reduce((so, pct) => so + pct, 0) / known.length : null;
  };

  const first = [...receipts, ...payments].map((row) => (row.date > today ? today : row.date)).sort()[0];
  const months: RoiMonth[] = [];
  const unrated = new Set<string>();
  const interestBy = new Map<string, number>();
  let [receivedSoFar, spentSoFar, interestSoFar, most] = [0, 0, 0, 0];
  const againstOf = (spentTo: number, interestTo: number) => (rules.against === 'invested' ? most : rules.against === 'cost' ? spentTo + interestTo : spentTo);

  for (let month = first ? monthOf(first) : ''; month && month <= monthOf(today); month = nextMonth(month)) {
    const days = daysIn(month);
    const last = month === monthOf(today) ? Number(today.slice(8, 10)) : days;
    const seen = new Set<number>();
    /** Money times time that bore interest, and the same times its rate: their quotient is the average rate. */
    let [borne, atRate] = [0, 0];
    let interest = 0;
    paidBack = 0;
    /** `amount` for a part of the month: one day of it, or all of it at once. */
    const charge = (pot: Pot, amount: number, date: string, isDay: boolean) => {
      if (!rules.charge || amount <= 0) return;
      const pct = rateOf(pot, date);
      const name = pot.account?.name ?? NO_ACCOUNT;
      if (pct === null) {
        unrated.add(name);
        return;
      }
      seen.add(pct);
      const part = isDay ? amount / days : amount;
      borne += part;
      atRate += part * pct;
      // A yearly rate by the day is over 365, as Bank Balance and the banks count it.
      const its = (amount * pct) / 100 / (isDay ? (per === 'year' ? 365 : days) : per === 'year' ? 12 : 1);
      pot.waiting += its;
      interest += its;
      interestBy.set(name, (interestBy.get(name) ?? 0) + its);
    };
    if (rules.count === 'opening') for (const pot of pots) charge(pot, owed(pot), `${month}-01`, false);
    let highest = { sum: inProject(), date: `${month}-01`, of: pots.map((pot) => [pot, owed(pot)] as const) };
    for (let day = 1; day <= last; day += 1) {
      const date = `${month}-${String(day).padStart(2, '0')}`;
      for (const flow of byDay.get(date) ?? []) move(flow);
      most = Math.max(most, inProject());
      if (rules.count === 'days') for (const pot of pots) charge(pot, owed(pot), date, true);
      if (rules.count === 'highest' && inProject() > highest.sum) highest = { sum: inProject(), date, of: pots.map((pot) => [pot, owed(pot)] as const) };
    }
    if (rules.count === 'highest') for (const [pot, amount] of highest.of) charge(pot, amount, highest.date, false);
    // Added when the month is over, as the bank debits it.
    if (last === days && (rules.adding === 'month' || (rules.adding === 'year' && month.endsWith('-03')))) {
      for (const pot of pots) {
        pot.added += pot.waiting;
        pot.waiting = 0;
      }
      // Money received ahead pays that interest too.
      const spare = Math.max(ahead, 0);
      ahead -= spare;
      receive(spare);
      most = Math.max(most, inProject());
    }
    // Paid back, with no interest of it still to be added.
    pots = pots.filter((pot) => owed(pot) + (rules.adding === 'never' ? 0 : pot.waiting) > 0.000001);
    interest = round(interest);
    interestSoFar = round(interestSoFar + interest);
    receivedSoFar = round(receivedSoFar + receivedIn(month));
    spentSoFar = round(spentSoFar + spentIn(month));
    months.push({
      month, received: receivedIn(month), spent: spentIn(month), ccSpent: lentIn(month), paidBack: round(paidBack), balance: round(inProject()),
      ratePct: borne > 0 ? Math.round((atRate / borne) * (seen.size > 1 ? 100 : 10000)) / (seen.size > 1 ? 100 : 10000) : null, isMixed: seen.size > 1, interest, interestSoFar,
      roiPct: percentOf(receivedSoFar - spentSoFar - interestSoFar, againstOf(spentSoFar, interestSoFar)),
    });
  }

  const [received, spent] = [total(receipts), total(payments)];
  const net = round(received - spent);
  const after = round(net - interestSoFar);
  const roiAfter = percentOf(after, againstOf(spent, interestSoFar));
  const elapsed = first ? Math.max(1, (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / 86_400_000 / 30.4375) : 1;
  const spentBy = new Map<string, number>();
  for (const payment of lent) {
    const name = lentBy(payment)?.name ?? NO_ACCOUNT;
    spentBy.set(name, (spentBy.get(name) ?? 0) + payment.amount);
  }
  return {
    months, received, spent, net, ccSpent: total(lent), unknownSpent: total(payments.filter((payment) => payment.from === 'unknown')), isCharged: rules.charge, ratePer: per, unrated: [...unrated].sort(),
    interest: interestSoFar, after, balance: round(inProject()), most: round(most),
    accounts: [...spentBy].map(([name, amount]) => ({ name, spent: round(amount), interest: round(interestBy.get(name) ?? 0) })).sort((a, b) => b.spent - a.spent),
    roiBefore: percentOf(net, againstOf(spent, 0)), roiAfter, roiAMonth: roiAfter === null ? null : Math.round((roiAfter / elapsed) * 100) / 100 || 0, toBreakEven: Math.max(0, round(-after)),
  };
}

/* ── What if more is spent from Cash Credit ──────────────────────────────────────────────────── */

export interface CcPlan {
  interest: number;
  /** To be received before anything is gained: the money and its interest. */
  toGetBack: number;
  /** Null until what is expected back is given. */
  gain: number | null;
  roiPct: number | null;
}

/** Money drawn for a number of whole months and paid back at the end of them. */
export function ccPlan(plan: { amount: number; months: number; pct: number; per: RatePer; adding: RoiRules['adding']; back: number | null }): CcPlan {
  const rate = (plan.per === 'year' ? plan.pct / 12 : plan.pct) / 100;
  const every = plan.adding === 'month' ? 1 : plan.adding === 'year' ? 12 : Infinity;
  let [base, waiting, interest] = [plan.amount, 0, 0];
  for (let month = 1; month <= plan.months; month += 1) {
    const its = base * rate;
    interest += its;
    waiting += its;
    if (month % every === 0) {
      base += waiting;
      waiting = 0;
    }
  }
  interest = round(interest);
  const toGetBack = round(plan.amount + interest);
  const gain = plan.back === null ? null : round(plan.back - toGetBack);
  return { interest, toGetBack, gain, roiPct: gain === null ? null : percentOf(gain, plan.amount) };
}
