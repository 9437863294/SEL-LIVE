import type { Dispatch, SetStateAction } from 'react';
import type { HrSettings } from '@/lib/hr-requirement';
import type { HrSettingsPatch } from '@/lib/hr-requirement-service';

/**
 * What HR Settings hands a section component: the shared draft, whether the user may edit, which
 * save is running, and `persist` — writes `paths` (dotted, each written whole) from `patch`, reloads
 * the settings and toasts "<label> saved".
 */
export interface HrSettingsSectionProps {
  draft: HrSettings;
  setDraft: Dispatch<SetStateAction<HrSettings>>;
  canEdit: boolean;
  savingSection: string | null;
  persist: (key: string, patch: HrSettingsPatch, paths: string[], label: string) => Promise<void>;
}
