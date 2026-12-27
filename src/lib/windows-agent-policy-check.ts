/**
 * What the policy form checks before it saves, and how a setting's value reads.
 *
 * Pure, so `node --test` can run it. `sanitizePolicySettings` clamps an out-of-range number and drops
 * a malformed one without a word, which is right for a stored document and wrong for a form: somebody
 * types 10 seconds, saves, and gets a policy that says 60. So the form is told first — with the
 * sanitiser's own limits, asked of the sanitiser itself, so the two cannot come to disagree.
 */

import type { AgentPolicySettings, PolicyScopeKind, WindowsAgentPolicy } from './windows-agent-model.ts';
import { AGENT_POLICY_KEYS, DEFAULT_AGENT_POLICY, sanitizePolicySettings } from './windows-agent-policy.ts';
import { normalizeBlockedDomains } from './website-blocking.ts';

export type PolicyKey = keyof AgentPolicySettings;
export type PolicyFieldKind = 'switch' | 'number' | 'clock' | 'domains' | 'choice';
export type PolicyUnit = 'seconds' | 'minutes' | 'days';

/** A number is kept as typed, so its box can be empty for a moment. A key left out is inherited. */
export type DraftValue = boolean | string | string[];
export type PolicyDraft = Partial<Record<PolicyKey, DraftValue>>;

export function fieldKind(key: PolicyKey): PolicyFieldKind {
  const fallback = DEFAULT_AGENT_POLICY[key];
  if (typeof fallback === 'boolean') return 'switch';
  if (typeof fallback === 'number') return 'number';
  if (Array.isArray(fallback)) return 'domains';
  return key === 'notificationMode' ? 'choice' : 'clock';
}

export function unitOf(key: PolicyKey): PolicyUnit | null {
  if (key.endsWith('Seconds')) return 'seconds';
  if (key.endsWith('Minutes')) return 'minutes';
  return key.endsWith('Days') ? 'days' : null;
}

/** The lowest and highest number the sanitiser lets through. */
export function limitsOf(key: PolicyKey): { min: number; max: number } | null {
  if (fieldKind(key) !== 'number') return null;
  const clamp = (value: number) => Number(sanitizePolicySettings({ [key]: value })[key]);
  return { min: clamp(-1e12), max: clamp(1e12) };
}

/* ── values as text ──────────────────────────────────────────────────────────────────────────── */

/** "45 s", "15 min", "1 h 30 min". */
export function humanSeconds(total: number): string {
  const seconds = Math.max(0, Math.round(total));
  const parts = [
    [Math.floor(seconds / 3600), 'h'],
    [Math.floor((seconds % 3600) / 60), 'min'],
    [seconds % 60, 's'],
  ].filter(([amount]) => Number(amount) > 0);
  return parts.length ? parts.map(([amount, unit]) => `${amount} ${unit}`).join(' ') : '0 s';
}

export const NOTIFICATION_MODE_LABELS: Record<string, string> = {
  TOAST_AND_TRAY: 'Popup and tray',
  TRAY_ONLY: 'Tray only, no popup',
  CRITICAL_ONLY: 'High and critical only',
  OFF: 'Off',
};

/** A setting's value the way its label reads: never "false", "900" or an enum's name. */
export function valueText(key: PolicyKey, value: unknown): string {
  if (typeof value === 'boolean') return value ? 'On' : 'Off';
  if (Array.isArray(value)) return value.length === 0 ? 'None' : `${value.length} ${value.length === 1 ? 'site' : 'sites'}`;
  if (key === 'notificationMode') return NOTIFICATION_MODE_LABELS[String(value)] ?? String(value);
  if (typeof value !== 'number') return String(value);
  if (value === 0 && key === 'reauthAfterLockSeconds') return 'At every unlock';
  if (value === 0 && key === 'offlineGraceMinutes') return 'Not allowed';
  const unit = unitOf(key);
  if (unit === 'days') return `${value} ${value === 1 ? 'day' : 'days'}`;
  return unit === null ? String(value) : value === 0 ? 'None' : humanSeconds(unit === 'minutes' ? value * 60 : value);
}

/* ── the draft ───────────────────────────────────────────────────────────────────────────────── */

export function draftValue(value: AgentPolicySettings[PolicyKey]): DraftValue {
  if (typeof value === 'number') return String(value);
  return Array.isArray(value) ? [...value] : (value as boolean | string);
}

/** A stored policy as the form edits it: what the agents make of it, not what was once written. */
export function draftOf(settings: AgentPolicySettings | undefined): PolicyDraft {
  const clean = sanitizePolicySettings(settings);
  const draft: PolicyDraft = {};
  for (const key of AGENT_POLICY_KEYS) if (clean[key] !== undefined) draft[key] = draftValue(clean[key]);
  return draft;
}

const n = (value: number) => value.toLocaleString('en-IN');

function problemOf(key: PolicyKey, value: DraftValue): string | null {
  const kind = fieldKind(key);
  if (kind === 'number') {
    const text = String(value).trim();
    if (!text) return 'Enter a number.';
    if (!/^\d+$/.test(text)) return 'Enter a whole number.';
    const limits = limitsOf(key);
    if (limits && (Number(text) < limits.min || Number(text) > limits.max)) {
      return `Enter ${n(limits.min)} to ${n(limits.max)}${unitOf(key) ? ` ${unitOf(key)}` : ''}.`;
    }
    return null;
  }
  if (kind === 'clock') return sanitizePolicySettings({ [key]: value })[key] === undefined ? 'Enter a time.' : null;
  if (kind === 'domains') {
    const asked = normalizeBlockedDomains(value as string[]).length;
    const kept = (sanitizePolicySettings({ [key]: value })[key] as string[]).length;
    return asked > kept ? `At most ${n(kept)} sites. Remove ${n(asked - kept)}.` : null;
  }
  return null;
}

/** Pairs that are fine one by one and nonsense together. The message lands on the one set here. */
const PAIRS: readonly {
  key: PolicyKey;
  other: PolicyKey;
  fits: (value: number | string, other: number | string) => boolean;
  onKey: (other: string) => string;
  onOther: (value: string) => string;
  /** Skipped while this switch is off. */
  onlyWith?: PolicyKey;
}[] = [
  {
    key: 'extendedIdleThresholdSeconds',
    other: 'idleThresholdSeconds',
    fits: (value, other) => value > other,
    onKey: (other) => `Must be longer than “Idle after”, which is ${other}.`,
    onOther: (value) => `Must be shorter than “Extended idle after”, which is ${value}.`,
  },
  {
    key: 'workdayEnd',
    other: 'workdayStart',
    fits: (value, other) => value > other,
    onKey: (other) => `Must be after the workday starts, at ${other}.`,
    onOther: (value) => `Must be before the workday ends, at ${value}.`,
  },
  {
    key: 'lunchBreakEnd',
    other: 'lunchBreakStart',
    fits: (value, other) => value > other,
    onKey: (other) => `Must be after lunch starts, at ${other}.`,
    onOther: (value) => `Must be before lunch ends, at ${value}.`,
    onlyWith: 'lunchBreakEnabled',
  },
  {
    key: 'idleLockWarningSeconds',
    other: 'idleLockSeconds',
    fits: (value, other) => value < other,
    onKey: (other) => `Must be shorter than the time before the lock, which is ${other}.`,
    onOther: (value) => `Must be longer than its countdown, which is ${value}.`,
  },
  {
    key: 'activityBatchIntervalSeconds',
    other: 'heartbeatIntervalSeconds',
    fits: (value, other) => value >= other,
    onKey: (other) => `Must not be shorter than the heartbeat, which is ${other}.`,
    onOther: (value) => `Must not be longer than the upload interval, which is ${value}.`,
  },
];

export interface DraftCheck {
  problems: Partial<Record<PolicyKey, string>>;
  /** What would be saved. Meant for saving only when there are no problems. */
  settings: AgentPolicySettings;
}

/**
 * Check a draft on its own and against what it inherits: a department that sets only its idle limit
 * is measured against the extended limit it gets from the company.
 */
export function checkDraft(draft: PolicyDraft, inherited: Required<AgentPolicySettings> = DEFAULT_AGENT_POLICY): DraftCheck {
  const problems: DraftCheck['problems'] = {};
  const usable: Record<string, DraftValue> = {};
  for (const key of AGENT_POLICY_KEYS) {
    const value = draft[key];
    if (value === undefined) continue;
    const problem = problemOf(key, value);
    if (problem) problems[key] = problem;
    else usable[key] = value;
  }
  const settings = sanitizePolicySettings(usable);
  const inForce = <K extends PolicyKey>(key: K) => settings[key] ?? inherited[key];

  for (const pair of PAIRS) {
    if (draft[pair.key] === undefined && draft[pair.other] === undefined) continue;
    if (problems[pair.key] || problems[pair.other]) continue;
    if (pair.onlyWith && inForce(pair.onlyWith) === false) continue;
    const value = inForce(pair.key) as number | string;
    const other = inForce(pair.other) as number | string;
    if (pair.fits(value, other)) continue;
    if (draft[pair.key] !== undefined) problems[pair.key] = pair.onKey(valueText(pair.other, other));
    else problems[pair.other] = pair.onOther(valueText(pair.key, value));
  }
  return { problems, settings };
}

/* ── scopes ──────────────────────────────────────────────────────────────────────────────────── */

export const SCOPE_WORDS: Record<PolicyScopeKind, string> = {
  COMPANY: 'Company',
  DEPARTMENT: 'Department',
  USER: 'Person',
  DEVICE: 'Computer',
};

type Scoped = Pick<WindowsAgentPolicy, 'scopeKind' | 'scopeId'>;
const scopeKey = (scope: Scoped) => `${scope.scopeKind}:${scope.scopeKind === 'COMPANY' ? '' : scope.scopeId ?? ''}`;

/** The policy a scope already has. */
export function policyFor<T extends Scoped>(policies: readonly T[], scope: Scoped): T | null {
  return policies.find((policy) => scopeKey(policy) === scopeKey(scope)) ?? null;
}

/** Scopes with more than one policy, from before a second one was refused. */
export function doubledScopes<T extends Scoped & { scopeLabel: string }>(policies: readonly T[]): { label: string; count: number }[] {
  const found = new Map<string, { label: string; count: number }>();
  for (const policy of policies) {
    const entry = found.get(scopeKey(policy)) ?? { label: policy.scopeLabel, count: 0 };
    entry.count += 1;
    found.set(scopeKey(policy), entry);
  }
  return [...found.values()].filter((entry) => entry.count > 1);
}

export const settingsSet = (policy: Pick<WindowsAgentPolicy, 'settings'>): PolicyKey[] => {
  const clean = sanitizePolicySettings(policy.settings);
  return AGENT_POLICY_KEYS.filter((key) => clean[key] !== undefined);
};
