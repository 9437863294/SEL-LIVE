/** Security events, from Google Cloud's audit log and from what is done in this module. */

export const SECURITY_KINDS = {
  iam: 'Permission change',
  account: 'Service account change',
  config: 'Configuration change',
  created: 'New resource',
  denied: 'Access refused',
  quota: 'Quota exceeded',
  settings: 'Monitoring settings',
  sensitive: 'Sensitive data opened',
  export: 'Export',
  incident: 'Incident change',
} as const;
export type SecurityKind = keyof typeof SECURITY_KINDS;
export type SecuritySeverity = 'critical' | 'warning' | 'info';
export type Review = 'open' | 'reviewed' | 'dismissed';
export const REVIEWS: Record<Review, string> = { open: 'To be reviewed', reviewed: 'Reviewed', dismissed: 'Not a concern' };

export interface SecurityEvent {
  id: string;
  at: number;
  kind: SecurityKind;
  severity: SecuritySeverity;
  source: 'Google Cloud' | 'SEL Live';
  /** "SetIamPolicy" */
  action: string;
  service: string;
  resource: string;
  /** Who did it: shown only with "View Sensitive". */
  actor: string;
  review: Review;
  note: string;
  reviewedBy: string | null;
  reviewedAt: number | null;
}

const PUBLIC = /allUsers|allAuthenticatedUsers/;
const STRONG = /roles\/(?:owner|editor|iam\.(?:securityAdmin|serviceAccountTokenCreator|serviceAccountKeyAdmin))/;

/** A website is open to everybody, and every rollout says so again. */
const WEBSITE = 'run.googleapis.com';

/** What an entry of the audit log is, by the name of what was called. Null: nothing to keep. */
export function classify({ method, service, code, added, policy }: { method: string; service: string; code: number; /** Who was given what, where the log says so. */ added: string | null; /** Else the whole policy, in which most is old. */ policy: string }): { kind: SecurityKind; severity: SecuritySeverity } | null {
  const name = method.split('.').pop() ?? method;
  if (code === 7) return { kind: 'denied', severity: 'warning' };
  if (code === 8) return { kind: 'quota', severity: 'warning' };
  // What failed for any other reason changed nothing.
  if (code !== 0) return null;
  if (/^SetI(?:am|AM)Policy$/i.test(name)) {
    const critical = added !== null ? PUBLIC.test(added) || STRONG.test(added) : PUBLIC.test(policy) && service !== WEBSITE;
    return { kind: 'iam', severity: critical ? 'critical' : 'warning' };
  }
  if (/ServiceAccountKey$/.test(name) && /^(?:Create|Upload)/.test(name)) return { kind: 'account', severity: 'critical' };
  if (/ServiceAccount/.test(name) && /^(?:Create|Delete|Update|Patch|Enable|Disable|Undelete)/.test(name)) return { kind: 'account', severity: 'warning' };
  if (/^(?:Create|Insert)/i.test(name)) return { kind: 'created', severity: 'info' };
  if (/^(?:Delete|Destroy)/i.test(name)) return { kind: 'config', severity: 'warning' };
  if (/^(?:Replace|Update|Patch|Enable|Disable|Set)/i.test(name)) return { kind: 'config', severity: service === 'serviceusage.googleapis.com' ? 'warning' : 'info' };
  return null;
}
