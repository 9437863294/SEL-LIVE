/**
 * How far Supply, Civil and Erection have come, in rupees: what the BOQ is worth, what is done, what
 * the client has agreed to, and what is left.
 *
 * Every figure is the one on the scope's own page: Supply through `buildSupplyPipeline`, Civil and
 * Erection through `buildCivilHeadline`. Only the reading differs, because this runs on the server.
 *
 * Pure: the registers are handed over, so it is tested without a database.
 */

import type { MeasurementEntryLike } from '../civil-execution.ts';
import { buildCivilBoqLines, buildCivilHeadline, civilSubItemLinks, type ExecutionHubScope } from '../project-management-civil-progress.ts';
import { summariseBoq } from '../project-management-boq-dashboard.ts';
import { buildDprBreakdown, type DprSubItem } from '../project-management-dpr-breakdown.ts';
import { buildDprPlan, dprCalendar, dprUnitDecimals, sanitizeDprSettings } from '../project-management-dpr-plan.ts';
import type { DprEntry, DprTarget } from '../project-management-dpr.ts';
import { buildSupplyDemand, buildSupplyFunnel, buildSupplyPipeline } from '../project-management-supply-analytics.ts';
import { buildSupplyChainLines, type SupplyChainRecords, type SupplyRecord } from '../project-management-supply-chain-lines.ts';

export type ScopeKey = 'supply' | 'civil' | 'erection';

export interface ScopeStatus {
  key: ScopeKey;
  /** BOQ lines of the scope. */
  lines: number;
  /** What those lines are worth. */
  total: number;
  /** Supply: received at site. Civil and Erection: built, or certified where that is more. Never over `total`. */
  done: number;
  left: number;
  donePct: number | null;
  /** Supply: accepted by the client on an MVAC. Civil and Erection: certified in a JMC. */
  agreed: number;
  agreedPct: number | null;
  /** Supply only: value of the orders placed. */
  ordered: number | null;
  orderedPct: number | null;
  /** Civil and Erection only: percentage points ahead of the projections, or behind them. */
  aheadPoints: number | null;
}

/** A percentage of the BOQ, one decimal; null where the BOQ has no value to measure against. */
const share = (value: number, total: number): number | null => (total > 0 ? Math.round((value / total) * 1000) / 10 : null);
const money = (value: number): number => Math.round(value * 100) / 100;

const status = (key: ScopeKey, lines: number, total: number, done: number, agreed: number, more: Partial<ScopeStatus> = {}): ScopeStatus => {
  // Orders can be dearer than the BOQ, and a JMC can pass its quantity: past the total, nothing is left.
  const counted = total > 0 ? Math.min(done, total) : done;
  return {
    key, lines, total: money(total), done: money(counted), left: money(Math.max(0, total - counted)), donePct: share(counted, total), agreed: money(agreed),
    agreedPct: share(total > 0 ? Math.min(agreed, total) : agreed, total), ordered: null, orderedPct: null, aheadPoints: null, ...more,
  };
};

export type SupplyRegisters = SupplyChainRecords & { boqItems: readonly SupplyRecord[] };

export function supplyStatus(registers: SupplyRegisters): ScopeStatus {
  const demand = buildSupplyDemand(registers.boqItems, []);
  const stages = new Map(buildSupplyPipeline({ demand, funnel: buildSupplyFunnel(buildSupplyChainLines(registers)) }).map((stage) => [stage.key, stage.value]));
  const ordered = stages.get('ordered') ?? 0;
  const accepted = stages.get('mvac') ?? 0;
  // What the client has accepted has arrived, whether or not its GRN was recorded.
  return status('supply', demand.boqLineCount, demand.boqValue, Math.max(stages.get('grn') ?? 0, accepted), accepted, { ordered: money(ordered), orderedPct: share(ordered, demand.boqValue) });
}

export interface ExecutionRegisters {
  boqItems: readonly Record<string, unknown>[];
  entries: readonly DprEntry[];
  targets: readonly DprTarget[];
  subItems: readonly DprSubItem[];
  jmcEntries: readonly MeasurementEntryLike[];
  /** The project's Daily Progress settings as stored. */
  dprSettings: unknown;
}

/** As `useExecutionHubData` puts the same registers together for the scope's page. */
export function executionStatus(scope: ExecutionHubScope, registers: ExecutionRegisters, today: string): ScopeStatus {
  const { entries, targets, jmcEntries } = registers;
  const lines = buildCivilBoqLines(registers.boqItems, scope);
  const settings = sanitizeDprSettings(registers.dprSettings);
  const breakdown = buildDprBreakdown(lines.map(({ id, boqSlNo, erpSlNo, description, unit, boqQty, rate }) => ({ id, scope, boqSlNo, erpSlNo, description, unit, boqQty, rate })), registers.subItems);
  const unitById = new Map([...breakdown.nodes.values()].map((node) => [node.id, node.unit]));
  const plan = buildDprPlan(targets, { calendar: dprCalendar(settings), decimalsFor: (target) => dprUnitDecimals(unitById.get(target.boqItemId) || target.unit, settings) });
  const headline = buildCivilHeadline({ lines, entries, targets, jmcEntries, today, plan, subItemLinks: civilSubItemLinks(breakdown), scope });
  return status(scope === 'Civil' ? 'civil' : 'erection', lines.length, headline.boqValue, Math.max(headline.actualValue, headline.certifiedValue), headline.certifiedValue, {
    // Without a projection there is nothing to be ahead of or behind.
    aheadPoints: headline.plannedToDateValue > 0 ? headline.gapPoints : null,
  });
}

/** The whole BOQ in rupees: the project's contract value (the user's rule, 2026-12-30). */
export interface BoqWorth {
  value: number;
  /** The part of it on lines that are of none of the three scopes. */
  other: number;
  /** Lines with no price at all: they are not in `value`. */
  unpriced: number;
}

/** Added up as the BOQ page adds up its own "Contract value". */
export function boqWorth(boqItems: readonly Record<string, unknown>[]): BoqWorth {
  const { summary } = summariseBoq(boqItems.map((item) => ({ id: String(item.id ?? ''), item })));
  return { value: money(summary.contractValue), other: money(summary.byScope.other.value), unpriced: summary.unpriced };
}

export interface ScopesTotal {
  total: number;
  done: number;
  left: number;
  donePct: number | null;
}

export function scopesTotal(scopes: readonly ScopeStatus[]): ScopesTotal {
  const sum = (key: 'total' | 'done' | 'left') => money(scopes.reduce((so, scope) => so + scope[key], 0));
  const total = sum('total');
  return { total, done: sum('done'), left: sum('left'), donePct: share(sum('done'), total) };
}
