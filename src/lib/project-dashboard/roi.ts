/**
 * Return on investment of one project, day by day, after the interest on the bank's money in it.
 *
 * "Invested" is the bank's Cash Credit money, never anybody's own capital (the user, 2026-12-31:
 * "invest means my bank cc spend not the personal capital"). All that is spent is that money, and all
 * that is received pays it back ("spent, paid from cc both are same"), unless Data Control narrows
 * either to what went through a Cash Credit account. What the client pays brings it down, and until then it bears interest, as Bank Balance counts it: each
 * day's closing amount at that day's rate.
 *
 * Which accounts, at whose rate, whether it is counted by the day, the week or the month, and what the
 * return is measured on (all spending, or only the cash the project was short of) are the module's
 * settings (`roi-settings.ts`); this only works them out. The rows are days, and `groupDays` adds them
 * up into weeks or months, so the three always come to the same totals.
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

/** One receipt, with what the client set off against it (a credit note) already taken away. Below nought it is money that went back. */
export interface RoiReceipt extends DayAmount {
  /** It was credited to a Cash Credit account. */
  isToCc: boolean;
  /** Money came in. An adjustment is received in the books alone: it pays nothing back and is no cash flow. */
  isCash: boolean;
}

/** A Cash Credit account and the bank's rates for it, % a year, as Bank Balance › Interest Rate has them. */
export interface CcAccount {
  id: string;
  name: string;
  rates: { from: string; to: string | null; pct: number }[];
}

export type RatePer = 'month' | 'year';
export type Period = 'day' | 'week' | 'month';

export interface RoiRules {
  /** Whether interest is counted at all. */
  charge: boolean;
  /** What counts as paid from Cash Credit: all that was spent, or only the payments a Cash Credit account made. */
  counts: 'all' | 'cc';
  /** For `cc`: the Cash Credit accounts that count. Empty: every one. */
  accounts: string[];
  /** For `cc`: a payment with no bank account on record: left without interest, or taken as paid from Cash Credit. */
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
  /** What the interest is counted on: each day's amount, or the opening or highest amount of each week or month (`every`). */
  count: 'days' | 'opening' | 'highest';
  every: 'week' | 'month';
  /**
   * What the return is a percentage of: all that was spent; that and its interest; the cash flow, which
   * is only what had been spent and not yet received; or the Cash Credit money in use.
   */
  against: 'spent' | 'cost' | 'flow' | 'invested';
  /** For the last two, which go up and down: the most there was at the end of a day, or the average day. */
  flowBy: 'highest' | 'average';
  /** How the ROI page groups its rows and charts to begin with. */
  showBy: Period;
  /** The return the company wants, as a percentage. Null: none is set, and nothing is measured against one. */
  target: number | null;
}

export const DEFAULT_ROI_RULES: RoiRules = { charge: true, counts: 'all', accounts: [], unknown: 'leave', lowers: 'all', rateFrom: 'bank', rates: [], ratePer: 'month', adding: 'month', count: 'days', every: 'month', against: 'spent', flowBy: 'highest', showBy: 'month', target: null };

export interface RoiDay {
  /** 'YYYY-MM-DD' */
  date: string;
  received: number;
  spent: number;
  /** Of `spent`, what was paid from Cash Credit. */
  ccSpent: number;
  /** What was received and pays the Cash Credit money back: all of it, also where that is more than was in use (the user, 2026-12-31). */
  paidBack: number;
  /**
   * Cash Credit money in the project at the end of the day, with the interest added to it so far: what
   * was paid from it, less `paidBack`. Below nought, more has been received than was used.
   */
  balance: number;
  /** All the interest up to and including this day. */
  interestSoFar: number;
  /** The rate charged, per cent `ratePer`: the average by amount where `isMixed`. Null where nothing was charged. */
  ratePct: number | null;
  isMixed: boolean;
  /** Money times days charged on this day, for the average rate of a week or month. */
  borne: number;
  /** The return to the end of the day, after interest, as a percentage. */
  roiPct: number | null;
}

/** A day, a week or a month of the statement. */
export interface RoiPeriod extends Omit<RoiDay, 'date' | 'borne'> {
  /** Its first and last calendar day, whether or not the project had begun or it is over. */
  from: string;
  to: string;
  interest: number;
}

export interface RoiStatement {
  /** The first day money moved. */
  since: string | null;
  /** Every day from the first movement to today. The server sends them only to the page that shows them. */
  days: RoiDay[];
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
  interestThisMonth: number;
  /** The rate charged last, for the what-if to start with. */
  lastRatePct: number | null;
  /** Cash Credit money in the project now (below nought, received ahead), and the most there ever was. */
  balance: number;
  most: number;
  /** The most cash the project was ever short of, at the end of a day: spent and not yet received, from any account. */
  mostOut: number;
  /** What the return is a percentage of, in rupees. */
  base: number;
  /** What each Cash Credit account paid for the project. */
  accounts: { name: string; spent: number; interest: number }[];
  roiBefore: number | null;
  roiAfter: number | null;
  /** `roiAfter` as it stood at the end of last month. */
  roiLastMonth: number | null;
  /** What the money in use costs a day, as it stands now. */
  interestADay: number;
  /** The yearly return on the dates the money really moved (XIRR), before interest: to be held against the bank's rate. Null where it has no answer. */
  irrPct: number | null;
  /** The day the project had paid for itself and its interest, for good so far. */
  paidOffOn: string | null;
  /** How many days a rupee spent was out before it was received back, on average. */
  daysOut: number | null;
  /** `roiAfter` spread evenly over the months since the first movement. */
  roiAMonth: number | null;
  /** Still to be received before the project has paid for itself and the interest. */
  toBreakEven: number;
}

/** What was paid from another account, or from none on record, and counts all the same. */
export const NO_ACCOUNT = 'Other payments';

const round = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100 || 0;
const percentOf = (part: number, whole: number): number | null => (whole > 0 ? Math.round((part / whole) * 1000) / 10 || 0 : null);
const total = (rows: readonly DayAmount[]): number => round(rows.reduce((so, row) => so + row.amount, 0));

const monthOf = (date: string): string => date.slice(0, 7);
const daysIn = (month: string): number => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
const addDays = (date: string, days: number): string => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** The first and last day of the week (Monday to Sunday) or month a day is in. */
export function periodOf(date: string, by: Period): { from: string; to: string } {
  if (by === 'day') return { from: date, to: date };
  if (by === 'month') return { from: `${monthOf(date)}-01`, to: `${monthOf(date)}-${daysIn(monthOf(date))}` };
  const from = addDays(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7));
  return { from, to: addDays(from, 6) };
}

/** The days added up. A day or a week in which nothing moved and no interest ran is left out; every month is there. `start` is the interest before the first of these days. */
export function groupDays(days: readonly RoiDay[], by: Period, start = 0): RoiPeriod[] {
  const periods: (RoiPeriod & { borne: number; atRate: number })[] = [];
  let before = start;
  for (const { date, borne, ...day } of days) {
    const held = periods.at(-1);
    if (!held || date > held.to) {
      before = held?.interestSoFar ?? start;
      periods.push({ ...day, ...periodOf(date, by), interest: round(day.interestSoFar - before), borne, atRate: borne * (day.ratePct ?? 0) });
      continue;
    }
    for (const key of ['received', 'spent', 'ccSpent', 'paidBack'] as const) held[key] = round(held[key] + day[key]);
    held.isMixed = held.isMixed || day.isMixed || (held.ratePct !== null && day.ratePct !== null && held.ratePct !== day.ratePct);
    held.borne += borne;
    held.atRate += borne * (day.ratePct ?? 0);
    if (held.borne > 0) held.ratePct = asRate(held.atRate / held.borne, held.isMixed);
    Object.assign(held, { balance: day.balance, interestSoFar: day.interestSoFar, interest: round(day.interestSoFar - before), roiPct: day.roiPct });
  }
  const shown = by === 'month' ? periods : periods.filter((period) => period.received || period.spent || period.interest || period.paidBack);
  return shown.map(({ borne: _borne, atRate: _atRate, ...period }) => period);
}
/** An average is said to two decimals; a rate as it was entered. */
const asRate = (pct: number, isAverage: boolean): number => Math.round(pct * (isAverage ? 100 : 10000)) / (isAverage ? 100 : 10000);

/** The rate set here for one month. Null before the first one begins, and while none is set. */
export function rateIn(rules: Pick<RoiRules, 'rates'>, month: string): number | null {
  const begun = rules.rates.filter((rate) => rate.from <= month).sort((a, b) => a.from.localeCompare(b.from));
  return begun.at(-1)?.pct || null;
}

/** The bank's rate for an account on a day, as Bank Balance reads it: the latest that has begun and not ended. */
export function bankRateOn(account: Pick<CcAccount, 'rates'>, date: string): number | null {
  const inForce = account.rates.filter((rate) => rate.from && rate.from <= date && (!rate.to || rate.to >= date)).sort((a, b) => a.from.localeCompare(b.from));
  // A rate of nought is one nobody has filled in, here and in Settings.
  return inForce.at(-1)?.pct || null;
}

/** Money one account paid, until receipts have paid it back. The oldest is paid back first; what one account pays in a row is one sum. */
interface Pot {
  /** Null for a payment no Cash Credit account is on record for. */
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
  const receipts = whole(money.receipts, money.received, { isToCc: false, isCash: true });
  const payments = whole(money.payments, money.spent, { from: 'unknown' as const });

  const isAll = rules.counts === 'all';
  const counted = money.accounts.filter((account) => isAll || !rules.accounts.length || rules.accounts.includes(account.id));
  const byId = new Map(counted.map((account) => [account.id, account]));
  /** The Cash Credit account behind a payment; null for one taken as Cash Credit without an account; undefined for the rest. */
  const lentBy = ({ from }: RoiPayment): CcAccount | null | undefined => {
    const account = from === 'unknown' ? (rules.unknown === 'cc' ? null : undefined) : from === 'other' ? undefined : byId.get(from.cc);
    return account ?? (isAll ? null : account);
  };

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
  for (const receipt of receipts) if (receipt.isCash && (rules.lowers === 'all' || receipt.isToCc)) put(receipt.date, { amount: receipt.amount });

  /** By day; what is dated ahead shows today, where the totals have it. */
  const onDay = (rows: readonly DayAmount[]) => {
    const found = new Map<string, number>();
    for (const row of rows) {
      const date = row.date > today ? today : row.date;
      found.set(date, (found.get(date) ?? 0) + row.amount);
    }
    return (date: string) => round(found.get(date) ?? 0);
  };
  const receivedOn = onDay(receipts);
  const cashOn = onDay(receipts.filter((receipt) => receipt.isCash));
  const spentOn = onDay(payments);
  const lent = payments.filter((payment) => lentBy(payment) !== undefined);
  const lentOn = onDay(lent);

  let pots: Pot[] = [];
  /** Received before there was Cash Credit money to pay back: it goes against what is paid next. Below nought, more went back than ever came in. */
  let ahead = 0;
  let paidBack = 0;
  /** What has been paid back, the latest last, for money that goes back to the client to open again. */
  const settled: { account: CcAccount | null; amount: number }[] = [];
  const settle = (account: CcAccount | null, amount: number) => {
    if (amount <= 0) return;
    const last = settled.at(-1);
    if (last && last.account === account) last.amount += amount;
    else settled.push({ account, amount });
  };
  const lend = (account: CcAccount | null, amount: number) => {
    const last = pots.at(-1);
    if (last && last.account === account) last.money += amount;
    else pots.push({ account, money: amount, added: 0, waiting: 0 });
  };
  const receive = (amount: number) => {
    const short = Math.min(Math.max(-ahead, 0), amount);
    ahead += short;
    let left = amount - short;
    // Interest not added yet is not owed yet, and is left alone.
    for (const part of ['money', 'added'] as const) {
      for (const pot of pots) {
        const taken = Math.min(left, pot[part]);
        pot[part] -= taken;
        left -= taken;
        settle(pot.account, taken);
      }
    }
    ahead += left;
  };
  /** Money that goes back to the client: out of what is ahead, then out of what had been paid back, which the account has then lent again. */
  const giveBack = (amount: number) => {
    const spare = Math.min(Math.max(ahead, 0), amount);
    ahead -= spare;
    let left = amount - spare;
    while (left > 0 && settled.length) {
      const last = settled.at(-1)!;
      const again = Math.min(last.amount, left);
      last.amount -= again;
      left -= again;
      if (last.amount <= 0) settled.pop();
      lend(last.account, again);
    }
    ahead -= left;
  };
  const move = (flow: Flow) => {
    if (flow.account === undefined) {
      paidBack += flow.amount;
      if (flow.amount >= 0) receive(flow.amount);
      else giveBack(-flow.amount);
      return;
    }
    const covered = Math.min(Math.max(ahead, 0), flow.amount);
    ahead -= covered;
    settle(flow.account, covered);
    if (flow.amount > covered) lend(flow.account, flow.amount - covered);
  };
  const owed = (pot: Pot): number => pot.money + pot.added;
  const inProject = () => pots.reduce((so, pot) => so + owed(pot), 0);
  /** With what has been received ahead of it taken off, which bears no interest. */
  const standsAt = () => round(inProject() - Math.max(ahead, 0));

  /** The rate on a pot, % per `per`, or null where none is recorded. One without an account is at the average of the accounts that count. */
  const isBank = rules.rateFrom === 'bank';
  const per: RatePer = isBank ? 'year' : rules.ratePer;
  const lookUp = (account: CcAccount | null, date: string): number | null => {
    if (!isBank) return rateIn(rules, monthOf(date));
    if (account) return bankRateOn(account, date);
    const known = counted.flatMap((one) => bankRateOn(one, date) ?? []);
    return known.length ? known.reduce((so, pct) => so + pct, 0) / known.length : null;
  };
  /** Each account's rate is looked up once a day, however many payments it made. */
  const asked = new Map<CcAccount | null, { date: string; pct: number | null }>();
  const rateOf = (pot: Pot, date: string): number | null => {
    const held = asked.get(pot.account);
    if (held?.date === date) return held.pct;
    const pct = lookUp(pot.account, date);
    asked.set(pot.account, { date, pct });
    return pct;
  };

  const first = [...receipts, ...payments].map((row) => (row.date > today ? today : row.date)).sort()[0];
  const days: RoiDay[] = [];
  const flows: { day: number; amount: number }[] = [];
  let paidOffOn: string | null = null;
  const unrated = new Set<string>();
  const interestBy = new Map<string, number>();
  let [receivedSoFar, cashSoFar, spentSoFar, interest, most, mostOut, sumOut, sumCc] = [0, 0, 0, 0, 0, 0, 0, 0];
  const baseOf = (spentTo: number, interestTo: number): number => {
    if (rules.against === 'cost') return spentTo + interestTo;
    if (rules.against === 'spent') return spentTo;
    const isAverage = rules.flowBy === 'average' && days.length > 0;
    return rules.against === 'flow' ? (isAverage ? sumOut / days.length : mostOut) : isAverage ? sumCc / days.length : most;
  };

  /** What a week or month counted whole is charged on: the amounts it opened with, or stood at when they were highest. */
  let standing: { sum: number; date: string; of: (readonly [Pot, number])[] } = { sum: 0, date: '', of: [] };
  const standingOn = (date: string) => ({ sum: inProject(), date, of: pots.map((pot) => [pot, owed(pot)] as const) });

  for (let date = first ?? ''; date && date <= today; date = addDays(date, 1)) {
    const month = monthOf(date);
    const period = periodOf(date, rules.count === 'days' ? 'day' : rules.every);
    const seen = new Set<number>();
    /** Money times days that bore interest, and the same times its rate: their quotient is the average rate. */
    let [borne, atRate] = [0, 0];
    paidBack = 0;
    /** One day of the amount, or the whole week or month of it at once. */
    const charge = (pot: Pot, amount: number, on: string) => {
      if (!rules.charge || amount <= 0) return;
      const pct = rateOf(pot, on);
      const name = pot.account?.name ?? NO_ACCOUNT;
      if (pct === null) {
        unrated.add(name);
        return;
      }
      // A yearly rate by the day is over 365, as Bank Balance and the banks count it; by the month it is a twelfth.
      const aDay = per === 'year' ? 1 / 365 : 1 / daysIn(monthOf(on));
      const [length, share] = rules.count === 'days' ? [1, aDay] : rules.every === 'week' ? [7, 7 * aDay] : [daysIn(monthOf(on)), per === 'year' ? 1 / 12 : 1];
      seen.add(pct);
      borne += amount * length;
      atRate += amount * length * pct;
      const its = ((amount * pct) / 100) * share;
      pot.waiting += its;
      interest += its;
      interestBy.set(name, (interestBy.get(name) ?? 0) + its);
    };

    if (date === period.from || date === first) standing = standingOn(date);
    if (rules.count === 'opening' && date === period.from) for (const [pot, amount] of standing.of) charge(pot, amount, date);
    for (const flow of byDay.get(date) ?? []) move(flow);
    most = Math.max(most, inProject());
    if (rules.count === 'days') for (const pot of pots) charge(pot, owed(pot), date);
    if (rules.count === 'highest') {
      if (inProject() > standing.sum) standing = standingOn(date);
      if (date === period.to || date === today) for (const [pot, amount] of standing.of) charge(pot, amount, standing.date);
    }
    // Added when the month is over, as the bank debits it.
    if (date === periodOf(date, 'month').to && (rules.adding === 'month' || (rules.adding === 'year' && month.endsWith('-03')))) {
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
    // Paid back, with no interest of it still to be added or, in a week or month counted whole, charged.
    if (rules.count === 'days' || date === period.to) pots = pots.filter((pot) => owed(pot) + (rules.adding === 'never' ? 0 : pot.waiting) > 0.000001);

    receivedSoFar = round(receivedSoFar + receivedOn(date));
    cashSoFar = round(cashSoFar + cashOn(date));
    spentSoFar = round(spentSoFar + spentOn(date));
    const out = Math.max(0, spentSoFar - cashSoFar);
    mostOut = Math.max(mostOut, out);
    sumOut += out;
    sumCc += inProject();
    const day: RoiDay = {
      date, received: receivedOn(date), spent: spentOn(date), ccSpent: lentOn(date), paidBack: round(paidBack), balance: standsAt(), interestSoFar: round(interest),
      ratePct: borne > 0 ? asRate(atRate / borne, seen.size > 1) : null, isMixed: seen.size > 1, borne: round(borne), roiPct: null,
    };
    days.push(day);
    day.roiPct = percentOf(receivedSoFar - spentSoFar - interest, baseOf(spentSoFar, interest));
    if (spentSoFar > 0 && round(receivedSoFar - spentSoFar - interest) >= 0) paidOffOn ??= date;
    else paidOffOn = null;
    flows.push({ day: days.length, amount: cashOn(date) - spentOn(date) });
  }

  const interestSoFar = round(interest);
  const nowADay = rules.charge ? pots.reduce((so, pot) => so + ((owed(pot) * (rateOf(pot, today) ?? 0)) / 100) * (per === 'year' ? 1 / 365 : 1 / daysIn(monthOf(today))), 0) : 0;
  const [received, spent] = [total(receipts), total(payments)];
  const net = round(received - spent);
  const after = round(net - interestSoFar);
  const roiAfter = percentOf(after, baseOf(spent, interestSoFar));
  const elapsed = first ? Math.max(1, (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / 86_400_000 / 30.4375) : 1;
  const spentBy = new Map<string, number>();
  for (const payment of lent) {
    const name = lentBy(payment)?.name ?? NO_ACCOUNT;
    spentBy.set(name, (spentBy.get(name) ?? 0) + payment.amount);
  }
  // Before interest, the CC money has none added to it either.
  const beforeInterest = rules.against === 'invested' && rules.charge ? roiStatement(money, { ...rules, charge: false }, today).roiAfter : percentOf(net, baseOf(spent, 0));
  const monthStart = `${monthOf(today)}-01`;
  return {
    since: first ?? null, days, received, spent, net, ccSpent: total(lent), unknownSpent: total(payments.filter((payment) => payment.from === 'unknown')), isCharged: rules.charge, ratePer: per, unrated: [...unrated].sort(),
    interest: interestSoFar, interestThisMonth: round(interestSoFar - (days.findLast((day) => day.date < monthStart)?.interestSoFar ?? 0)), lastRatePct: days.findLast((day) => day.ratePct !== null)?.ratePct ?? null,
    after, balance: standsAt(), most: round(most), mostOut: round(mostOut), base: round(baseOf(spent, interestSoFar)),
    accounts: [...spentBy].map(([name, amount]) => ({ name, spent: round(amount), interest: round(interestBy.get(name) ?? 0) })).sort((a, b) => b.spent - a.spent),
    roiBefore: beforeInterest, roiAfter, roiLastMonth: days.findLast((day) => day.date < monthStart)?.roiPct ?? null, interestADay: round(nowADay), irrPct: yearlyReturn(flows), paidOffOn, daysOut: spent > 0 ? Math.round(sumOut / spent) : null,
    roiAMonth: roiAfter === null ? null : Math.round((roiAfter / elapsed) * 100) / 100 || 0, toBreakEven: Math.max(0, round(-after)),
  };
}

/* ── What is on its way ──────────────────────────────────────────────────────────────────────── */

/** Billed and not received, and passed for payment and not paid. */
export interface RoiToCome {
  toReceive: number;
  /** Deducted by the client, and neither released nor billed for yet: what is billed is in `toReceive`. */
  retention: number;
  toPay: number;
}
/** The statement as it would stand today, if something on its way had happened today. */
export interface RoiIf {
  pct: number | null;
  /** Received less spent and interest. */
  left: number;
  /** The interest a day from then on. */
  aDay: number;
}
/** Each worked out by the same sum as the statement itself. Null where there is nothing of the kind on its way. */
export interface RoiIfs {
  /** All of it: what is billed and held is received, and what waits is paid. */
  settled: RoiIf;
  received: RoiIf | null;
  released: RoiIf | null;
  paid: RoiIf | null;
}

export function roiIfs(money: RoiMoney, rules: RoiRules, { toReceive, retention, toPay }: RoiToCome, statement: RoiStatement, today: string): RoiIfs {
  const asIf = (its: RoiStatement): RoiIf => ({ pct: its.isCharged ? its.roiAfter : its.roiBefore, left: its.after, aDay: its.interestADay });
  const when = (received: number, paid: number): RoiIf | null =>
    received + paid > 0
      ? asIf(roiStatement({
          ...money, received: money.received === undefined ? undefined : money.received + received, spent: money.spent === undefined ? undefined : money.spent + paid,
          receipts: received ? [...money.receipts, { date: today, amount: received, isToCc: true, isCash: true }] : money.receipts, payments: paid ? [...money.payments, { date: today, amount: paid, from: 'unknown' }] : money.payments,
        }, rules, today))
      : null;
  return { settled: when(toReceive + retention, toPay) ?? asIf(statement), received: when(toReceive, 0), released: when(retention, 0), paid: when(0, toPay) };
}

/**
 * The yearly rate at which what came in is worth what went out, each on its day (XIRR). It has an
 * answer only once money that went out first has all come back, over a month at least: before that it
 * is a large minus that says nothing. Spending that goes on after that is no hindrance.
 */
export function yearlyReturn(flows: readonly { day: number; amount: number }[]): number | null {
  const moved = flows.filter((flow) => flow.amount);
  if (!moved.length || moved[0]!.amount > 0 || moved.reduce((so, flow) => so + flow.amount, 0) < 0 || moved.at(-1)!.day - moved[0]!.day < 30) return null;
  const worth = (rate: number) => moved.reduce((so, flow) => so + flow.amount / (1 + rate) ** ((flow.day - moved[0]!.day) / 365), 0);
  // It has all come back, so the rate is nought or more; over 1,000% a year says nothing either.
  let [low, high] = [0, 10];
  if (worth(high) >= 0) return null;
  for (let turn = 0; turn < 60; turn += 1) {
    const middle = (low + high) / 2;
    if (worth(middle) > 0) low = middle;
    else high = middle;
  }
  return Math.round(low * 1000) / 10 || 0;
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
