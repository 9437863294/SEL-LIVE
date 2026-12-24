'use client';

import { Loader2, Save } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { InfoTip } from '@/components/shared/info-tip';
import { HrSection } from './hr-ui';
import type { HrSettingsSectionProps } from './settings-section-types';

const SAVE_KEY = 'jd-options';

/** The longest texts `sanitizeHrAiSettings` keeps (src/lib/hr-recruitment-automation.ts). */
const MAX_LENGTH = 2000;

/**
 * HR Settings › AI & automation › Job descriptions: the paragraph about the company every new job
 * description starts with, and the house style Draft with AI follows (src/lib/hr-jd.ts). Saved on their
 * own, so this never rewrites the on/off switches above.
 */
export function HrJdSettingsSection({ draft, setDraft, canEdit, savingSection, persist }: HrSettingsSectionProps) {
  const set = (key: 'companyIntro' | 'jdStyleNotes', value: string) =>
    setDraft(prev => ({ ...prev, ai: { ...prev.ai, [key]: value.slice(0, MAX_LENGTH) } }));
  const saving = savingSection === SAVE_KEY;

  return (
    <HrSection
      title="Job descriptions"
      tip="How the requirement's Job description tab starts a new description, and how Draft with AI writes one. A description already saved keeps its own text."
      actions={
        canEdit && (
          <Button
            size="sm"
            className="gap-1.5"
            disabled={saving}
            onClick={() =>
              persist(
                SAVE_KEY,
                { ai: { companyIntro: draft.ai.companyIntro, jdStyleNotes: draft.ai.jdStyleNotes } },
                ['ai.companyIntro', 'ai.jdStyleNotes'],
                'Job description options',
              )
            }
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Save
          </Button>
        )
      }
    >
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <div className="min-w-0">
          <div className="flex h-4 items-center gap-1">
            <Label htmlFor="hr-jd-company-intro" className="text-xs">
              About the company
            </Label>
            <InfoTip label="About “About the company”">
              The paragraph every new job description starts with, under “About the company”. Draft with AI also reads it to know the company. HR can still change it on each description.
            </InfoTip>
          </div>
          <Textarea
            id="hr-jd-company-intro"
            className="mt-1"
            rows={6}
            maxLength={MAX_LENGTH}
            disabled={!canEdit}
            value={draft.ai.companyIntro}
            onChange={event => set('companyIntro', event.target.value)}
          />
          <p className="mt-1 text-right text-[11px] tabular-nums text-muted-foreground">
            {draft.ai.companyIntro.length}/{MAX_LENGTH}
          </p>
        </div>
        <div className="min-w-0">
          <div className="flex h-4 items-center gap-1">
            <Label htmlFor="hr-jd-style-notes" className="text-xs">
              House style for Draft with AI
            </Label>
            <InfoTip label="About the house style">
              What every draft should follow: tone, length, what to stress. For example “Keep responsibilities to eight points; mention safety for every site role; plain words, no jargon.” Claude follows it unless it would mean inventing facts or asking for personal details such as age or gender.
            </InfoTip>
          </div>
          <Textarea
            id="hr-jd-style-notes"
            className="mt-1"
            rows={6}
            maxLength={MAX_LENGTH}
            disabled={!canEdit}
            placeholder="Tone, length, what to stress…"
            value={draft.ai.jdStyleNotes}
            onChange={event => set('jdStyleNotes', event.target.value)}
          />
          <p className="mt-1 text-right text-[11px] tabular-nums text-muted-foreground">
            {draft.ai.jdStyleNotes.length}/{MAX_LENGTH}
          </p>
        </div>
      </div>
    </HrSection>
  );
}
