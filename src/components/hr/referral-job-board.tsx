'use client';

import { useMemo, useState } from 'react';
import { Briefcase, Check, Copy, ExternalLink, MapPin, MessageCircle, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useCompanyProfile } from '@/hooks/use-company-profile';
import { useToast } from '@/hooks/use-toast';
import {
  careersVacancyOf,
  careersVacancyUrl,
  isPostingOpen,
  postingText,
  whatsAppShareUrl,
  type CareersVacancy,
} from '@/lib/hr-careers';
import { HR_COLLECTIONS, isRecruitingStatus, type HrRequirement, type HrSettings, type JobDescription } from '@/lib/hr-requirement';
import { HrSection } from './hr-ui';
import { useHrCollection, useHrPermissions } from './use-hr-config';

/**
 * HR › Employee Referrals › vacancies to share: the vacancies HR published to the employee referral
 * board (src/lib/hr-careers.ts). An employee can refer someone straight away (the page's Refer
 * dialog, with the requirement chosen) or share their own link — on WhatsApp or anywhere — and
 * whoever applies through it is filed as their referral, which they then follow under My referrals.
 *
 * Shown only with Referrals › Refer, while careers publishing and its referral channel are on.
 */
export function ReferralJobBoard({
  settings,
  userId,
  requirements,
  onRefer,
}: {
  settings: HrSettings;
  userId: string | null;
  requirements: HrRequirement[];
  onRefer: (requirement: HrRequirement) => void;
}) {
  const permissions = useHrPermissions();
  const on = settings.careers.enabled && settings.careers.channels.referral && permissions.can('Refer', 'Referrals');
  const { rows: descriptions } = useHrCollection<JobDescription>(HR_COLLECTIONS.jobDescriptions, on);
  const { profile } = useCompanyProfile();
  const { toast } = useToast();
  const [copied, setCopied] = useState<string | null>(null);

  const vacancies = useMemo(() => {
    const byId = new Map(requirements.map(requirement => [requirement.id, requirement]));
    const seen = new Set<string>();
    const rows: Array<{ vacancy: CareersVacancy; requirement: HrRequirement }> = [];
    for (const jd of descriptions) {
      const posting = jd.posting;
      if (!posting || jd.status !== 'Published' || !isPostingOpen(posting) || !posting.channels?.includes('referral') || seen.has(posting.slug)) continue;
      const requirement = byId.get(jd.requirementId || '');
      if (!requirement || !isRecruitingStatus(requirement.status)) continue;
      seen.add(posting.slug);
      rows.push({ vacancy: careersVacancyOf({ jobDescription: jd, requirement, posting }), requirement });
    }
    return rows.sort((a, b) => b.vacancy.publishedAt.localeCompare(a.vacancy.publishedAt));
  }, [descriptions, requirements]);

  if (!on || !vacancies.length) return null;

  const base = process.env.NEXT_PUBLIC_APP_URL || (typeof window === 'undefined' ? '' : window.location.origin);
  const company = profile.legalName || 'We';
  const linkOf = (vacancy: CareersVacancy) => careersVacancyUrl(base, vacancy.slug, 'referral', userId);

  const copy = async (vacancy: CareersVacancy) => {
    try {
      await navigator.clipboard.writeText(linkOf(vacancy));
      setCopied(vacancy.slug);
      window.setTimeout(() => setCopied(value => (value === vacancy.slug ? null : value)), 1600);
    } catch {
      toast({ title: 'Could not copy your link', description: 'Open the vacancy and copy the address from the browser.', variant: 'destructive' });
    }
  };

  return (
    <HrSection
      title="Vacancies to share"
      tip="Published by HR for referrals. Refer someone yourself, or share your own link: anyone who applies through it is recorded as your referral, and you can follow it under My referrals."
      className="mb-4"
    >
      <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
        {vacancies.map(({ vacancy, requirement }) => (
          <div key={vacancy.slug} className="flex min-w-0 flex-col gap-2 rounded-lg border border-slate-200 bg-white p-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-slate-800">{vacancy.title}</p>
              <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                {vacancy.location && (
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3 w-3" /> {vacancy.location}
                  </span>
                )}
                {vacancy.experience && (
                  <span className="inline-flex items-center gap-1">
                    <Briefcase className="h-3 w-3" /> {vacancy.experience}
                  </span>
                )}
                {vacancy.closesOn && <span>Apply by {new Date(`${vacancy.closesOn}T12:00:00+05:30`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })}</span>}
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Button size="sm" variant="outline" className="h-8 gap-1.5" onClick={() => onRefer(requirement)}>
                <UserPlus className="h-3.5 w-3.5" /> Refer
              </Button>
              <Button size="sm" variant="outline" className="h-8 gap-1.5" onClick={() => void copy(vacancy)}>
                {copied === vacancy.slug ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                {copied === vacancy.slug ? 'Copied' : 'Copy my link'}
              </Button>
              <Button asChild size="sm" variant="ghost" className="h-8 gap-1.5 text-emerald-700">
                <a href={whatsAppShareUrl(postingText('referral', vacancy, { applyUrl: linkOf(vacancy), companyName: company }))} target="_blank" rel="noreferrer">
                  <MessageCircle className="h-3.5 w-3.5" /> WhatsApp
                </a>
              </Button>
              <Button asChild size="sm" variant="ghost" className="h-8 gap-1.5">
                <a href={careersVacancyUrl(base, vacancy.slug)} target="_blank" rel="noreferrer">
                  <ExternalLink className="h-3.5 w-3.5" /> View
                </a>
              </Button>
            </div>
          </div>
        ))}
      </div>
    </HrSection>
  );
}
