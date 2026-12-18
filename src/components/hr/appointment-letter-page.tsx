'use client';

import { useEffect, useMemo, useState } from 'react';
import { doc, getDoc, onSnapshot } from 'firebase/firestore';
import { Loader2, Mail } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { StatusBadge } from '@/components/shared/status-badge';
import { useToast } from '@/hooks/use-toast';
import { useBackNavigation } from '@/hooks/use-back-navigation';
import { useCompanyProfile } from '@/hooks/use-company-profile';
import { db } from '@/lib/firebase';
import { HR_COLLECTIONS, hrStatusLabel, type Candidate, type HrOffer, type JoiningRecord } from '@/lib/hr-requirement';
import {
  APPOINTMENT_LETTER_TOKENS,
  DEFAULT_APPOINTMENT_LETTER_TEMPLATE,
  appointmentJoiningDate,
  appointmentLetterFacts,
  appointmentLetterSource,
  defaultOfferLetterEdition,
  renderOfferLetter,
  sanitizeOfferLetterEdition,
  sanitizeOfferLetterTemplate,
  todayLetterDate,
  type OfferLetterEdition,
  type OfferLetterSource,
} from '@/lib/hr-offer-letter';
import { APPOINTMENT_LETTER_CLOSED_STATUSES, HrControlError, saveAppointmentLetter } from '@/lib/hr-requirement-service';
import { HrAccessDenied, HrAlertNotice, HrEmptyState, HrLoader, hrBadgeTone } from './hr-ui';
import { LetterWorkspace } from './letter-workspace';
import { AppointmentEmailDialog } from './appointment-email-dialog';
import { useHrConfig, useHrPermissions } from './use-hr-config';

/**
 * A joining's appointment letter — a separate document from the offer letter, with its own template
 * (HR Settings › Appointment letter) and its own reference series. It reads the joining record for
 * the post and the date of joining, and the offer for the CTC, probation and the offer letter's
 * reference and date.
 */
export default function AppointmentLetterPage({ joiningId }: { joiningId: string }) {
  const { toast } = useToast();
  const { settings, actor, loading: configLoading } = useHrConfig();
  const permissions = useHrPermissions();
  const { profile } = useCompanyProfile();
  const back = useBackNavigation('/hr/joining', { fallbackLabel: 'Back to joining' });

  const [joining, setJoining] = useState<JoiningRecord | null>(null);
  const [joiningLoaded, setJoiningLoaded] = useState(false);
  const [offer, setOffer] = useState<HrOffer | null>(null);
  const [candidate, setCandidate] = useState<Candidate | null>(null);
  const [edits, setEdits] = useState<OfferLetterEdition | null>(null);
  const [saving, setSaving] = useState(false);
  const [emailOpen, setEmailOpen] = useState(false);
  const [preparingEmail, setPreparingEmail] = useState(false);

  useEffect(() => {
    if (!joiningId) return;
    return onSnapshot(
      doc(db, HR_COLLECTIONS.joiningRecords, joiningId),
      snapshot => {
        setJoining(snapshot.exists() ? ({ id: snapshot.id, ...snapshot.data() } as JoiningRecord) : null);
        setJoiningLoaded(true);
      },
      () => setJoiningLoaded(true),
    );
  }, [joiningId]);

  const offerId = joining?.offerId || '';
  const candidateId = joining?.candidateId || '';
  useEffect(() => {
    let cancelled = false;
    if (offerId) {
      getDoc(doc(db, HR_COLLECTIONS.offers, offerId))
        .then(snapshot => {
          if (!cancelled) setOffer(snapshot.exists() ? ({ id: snapshot.id, ...snapshot.data() } as HrOffer) : null);
        })
        .catch(() => {
          // Without the offer the letter still renders; the CTC and offer-letter facts print as blanks.
        });
    }
    if (candidateId) {
      getDoc(doc(db, HR_COLLECTIONS.candidates, candidateId))
        .then(snapshot => {
          if (!cancelled) setCandidate(snapshot.exists() ? ({ id: snapshot.id, ...snapshot.data() } as Candidate) : null);
        })
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
  }, [offerId, candidateId]);

  /** The joining's facts first (they are the later word), the offer's where the joining has none. */
  const source = useMemo<OfferLetterSource | null>(() => (joining ? appointmentLetterSource(joining, offer) : null), [joining, offer]);

  const saved = useMemo(
    () => sanitizeOfferLetterEdition(joining?.appointmentLetter, DEFAULT_APPOINTMENT_LETTER_TEMPLATE),
    [joining?.appointmentLetter],
  );
  const base = useMemo<OfferLetterEdition | null>(() => {
    if (!source) return null;
    return saved ?? defaultOfferLetterEdition(settings.offers.appointmentLetter, source, candidate, todayLetterDate());
  }, [source, saved, settings.offers.appointmentLetter, candidate]);
  const edition = edits ?? base;

  const letter = useMemo(() => {
    if (!joining || !source || !edition) return null;
    return renderOfferLetter(appointmentLetterFacts(joining, offer, candidate, profile), edition);
  }, [joining, source, edition, offer, candidate, profile]);

  const joiningRights = ['Confirm Joining', 'Postpone', 'Mark Not Joined', 'Manage Onboarding', 'Create Employee'] as const;
  const mayEdit = joiningRights.some(action => permissions.can(action, 'Joining'));
  const mayView = mayEdit || permissions.canViewSalary;
  const closed = !joining || APPOINTMENT_LETTER_CLOSED_STATUSES.includes(joining.status);

  const save = async (): Promise<boolean> => {
    if (!actor || !edition || !joining) return false;
    setSaving(true);
    try {
      const { referenceNo } = await saveAppointmentLetter(joining.id, edition, actor, { companyShort: profile.shortName });
      setEdits(null);
      toast({ title: 'Appointment letter saved', description: referenceNo });
      return true;
    } catch (error) {
      toast({
        title: 'Letter not saved',
        description: error instanceof HrControlError || error instanceof Error ? error.message : 'Something went wrong.',
        variant: 'destructive',
      });
      return false;
    } finally {
      setSaving(false);
    }
  };

  if (configLoading || !joiningLoaded) return <HrLoader label="Loading the appointment letter…" />;
  if (!mayView) return <HrAccessDenied what="appointment letters" />;
  if (!joining || !edition || !letter) {
    return <HrEmptyState title="Joining record not found" description="It may have been removed, or the link is wrong." />;
  }

  const recordedDate = appointmentJoiningDate(joining);

  /** The email carries the letter as saved: unsaved changes (or a letter never saved) are saved first. */
  const openEmail = async () => {
    if (edits !== null || !saved?.referenceNo) {
      setPreparingEmail(true);
      const ok = await save();
      setPreparingEmail(false);
      if (!ok) return;
    }
    setEmailOpen(true);
  };

  return (
    <LetterWorkspace
      extraActions={
        mayEdit && !closed ? (
          <>
            <Button
              size="sm"
              variant="outline"
              className="gap-1.5"
              disabled={saving || preparingEmail}
              onClick={() => void openEmail()}
              title="Email the letter to the candidate"
            >
              {preparingEmail ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Mail className="h-3.5 w-3.5" />}
              Email<span className="hidden sm:inline"> letter</span>
            </Button>
            {/* The dialog opens in its own overlay; it sits here only to share the toolbar's condition. */}
            {emailOpen && (
              <AppointmentEmailDialog
                joining={joining}
                fallbackEmail={offer?.sentToEmail || offer?.candidateEmail || candidate?.email || ''}
                onClose={() => setEmailOpen(false)}
              />
            )}
          </>
        ) : undefined
      }
      heading={`Appointment letter · ${joining.candidateName}`}
      subheading={`${joining.joiningNumber}${saved?.referenceNo ? ` · ${saved.referenceNo}` : ' · not saved yet'}`}
      status={
        <StatusBadge status={joining.status} tone={hrBadgeTone(joining.status)}>
          {hrStatusLabel(joining.status)}
        </StatusBadge>
      }
      back={back}
      letter={letter}
      edition={edition}
      editable={mayEdit && !closed}
      lockedNotice={
        closed ? (
          <HrAlertNotice tone="blue" title="Not issued">
            The candidate is marked {hrStatusLabel(joining.status).toLowerCase()}, so no appointment letter can be issued.
          </HrAlertNotice>
        ) : !joining.actualJoiningDate ? (
          <HrAlertNotice tone="amber" title="Joining not yet confirmed">
            The letter states the planned joining date. Once joining is confirmed, use the actual date from the editor.
          </HrAlertNotice>
        ) : undefined
      }
      dirty={edits !== null}
      saved={Boolean(saved)}
      saving={saving}
      onEdition={patch => setEdits({ ...edition, ...patch })}
      onSave={save}
      onResetTemplate={() =>
        setEdits({
          ...edition,
          template: {
            ...sanitizeOfferLetterTemplate(settings.offers.appointmentLetter, DEFAULT_APPOINTMENT_LETTER_TEMPLATE),
            page: edition.template.page,
          },
        })
      }
      tokens={APPOINTMENT_LETTER_TOKENS}
      joiningDateTip="The date the candidate joined (or is to join) — not the letter’s own date. It starts from the joining record: the actual date once joining is confirmed."
      joiningDateHint={
        recordedDate
          ? { date: recordedDate, label: joining.actualJoiningDate ? 'actual joining date' : 'the joining record’s date' }
          : undefined
      }
    />
  );
}
