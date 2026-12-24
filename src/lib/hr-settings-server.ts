import 'server-only';

import type { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { DEFAULT_HR_SETTINGS, HR_COLLECTIONS, type HrSettings } from '@/lib/hr-requirement';
import { hrCtcBasis, type HrCtcBasis } from '@/lib/hr-ctc';
import {
  sanitizeHrAiSettings,
  sanitizeHrCareersSettings,
  sanitizeHrInterviewPlanningSettings,
  sanitizeHrScreeningSettings,
  type HrAiSettings,
  type HrCareersSettings,
  type HrInterviewPlanningSettings,
  type HrScreeningSettings,
} from '@/lib/hr-recruitment-automation';

/**
 * HR settings as the Admin-SDK routes need them, merged over the defaults the same way
 * `loadHrSettings` (the browser's) does for these sections, so the server and the screens agree on
 * whether a feature is on.
 */
export interface HrServerSettings {
  /** The document as stored, for anything not resolved below. */
  raw: Partial<HrSettings>;
  general: HrSettings['general'];
  masters: HrSettings['masters'];
  ctcBasis: HrCtcBasis;
  ai: HrAiSettings;
  careers: HrCareersSettings;
  screening: HrScreeningSettings;
  planning: HrInterviewPlanningSettings;
  interviews: Pick<HrSettings['interviews'], 'rounds' | 'officeHub'>;
  notifications: HrSettings['notifications'];
}

export function resolveHrServerSettings(saved: Partial<HrSettings> | null | undefined): HrServerSettings {
  const raw = saved || {};
  const base = DEFAULT_HR_SETTINGS;
  const masters = { ...base.masters, ...(raw.masters || {}) };
  for (const key of ['grades', 'seniorManagementGrades', 'designations', 'qualifications', 'skills', 'talentPoolCategories'] as const) {
    const value = raw.masters?.[key];
    masters[key] = Array.isArray(value) && value.length > 0 ? value : base.masters[key];
  }
  const rounds = Array.isArray(raw.interviews?.rounds) && raw.interviews.rounds.length ? raw.interviews.rounds : base.interviews.rounds;
  return {
    raw,
    general: { ...base.general, ...(raw.general || {}) },
    masters,
    ctcBasis: hrCtcBasis(raw.compensation?.ctcBasis),
    ai: sanitizeHrAiSettings(raw.ai),
    careers: sanitizeHrCareersSettings(raw.careers),
    screening: sanitizeHrScreeningSettings(raw.screening),
    planning: sanitizeHrInterviewPlanningSettings(raw.interviews?.planning),
    interviews: { rounds, officeHub: { ...base.interviews.officeHub, ...(raw.interviews?.officeHub || {}) } },
    notifications: { ...base.notifications, ...(raw.notifications || {}) },
  };
}

export type HrAdminDb = ReturnType<typeof getFirebaseAdminFirestore>;

export async function loadHrServerSettings(db: HrAdminDb, organizationId: string): Promise<HrServerSettings> {
  const snapshot = await db.collection(HR_COLLECTIONS.settings).doc(organizationId || 'default').get();
  return resolveHrServerSettings((snapshot.exists ? snapshot.data() : null) as Partial<HrSettings> | null);
}
