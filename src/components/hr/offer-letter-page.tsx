'use client';

import { useEffect, useMemo, useState } from 'react';
import { doc, getDoc, onSnapshot } from 'firebase/firestore';
import { StatusBadge } from '@/components/shared/status-badge';
import { useToast } from '@/hooks/use-toast';
import { useBackNavigation } from '@/hooks/use-back-navigation';
import { useCompanyProfile } from '@/hooks/use-company-profile';
import { db } from '@/lib/firebase';
import { HR_COLLECTIONS, hrStatusLabel, type Candidate, type HrOffer } from '@/lib/hr-requirement';
import {
  OFFER_LETTER_TOKENS,
  defaultOfferLetterEdition,
  offerLetterFacts,
  renderOfferLetter,
  sanitizeOfferLetterEdition,
  sanitizeOfferLetterTemplate,
  todayLetterDate,
  type OfferLetterEdition,
} from '@/lib/hr-offer-letter';
import { HrControlError, OFFER_LETTER_EDITABLE_STATUSES, saveOfferLetter } from '@/lib/hr-requirement-service';
import { HrAccessDenied, HrAlertNotice, HrEmptyState, HrLoader, hrBadgeTone } from './hr-ui';
import { LetterWorkspace } from './letter-workspace';
import { useHrConfig, useHrPermissions } from './use-hr-config';

/**
 * One offer's letter: shown on its paper exactly as it prints. The editor (title and address, the
 * letter's date and the joining date, posting, reporting person, wording) opens on request. Saving
 * gives it its reference number; printing an unsaved letter saves it first, so no letter leaves the
 * office unnumbered. Once the offer is sent the letter is fixed.
 */
export default function OfferLetterPage({ offerId }: { offerId: string }) {
  const { toast } = useToast();
  const { settings, actor, loading: configLoading } = useHrConfig();
  const permissions = useHrPermissions();
  const { profile } = useCompanyProfile();
  const back = useBackNavigation('/hr/offers', { fallbackLabel: 'Back to offers' });

  const [offer, setOffer] = useState<HrOffer | null>(null);
  const [offerLoaded, setOfferLoaded] = useState(false);
  const [candidate, setCandidate] = useState<Candidate | null>(null);
  const [edits, setEdits] = useState<OfferLetterEdition | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!offerId) return;
    return onSnapshot(
      doc(db, HR_COLLECTIONS.offers, offerId),
      snapshot => {
        setOffer(snapshot.exists() ? ({ id: snapshot.id, ...snapshot.data() } as HrOffer) : null);
        setOfferLoaded(true);
      },
      () => setOfferLoaded(true),
    );
  }, [offerId]);

  const candidateId = offer?.candidateId || '';
  useEffect(() => {
    if (!candidateId) return;
    let cancelled = false;
    getDoc(doc(db, HR_COLLECTIONS.candidates, candidateId))
      .then(snapshot => {
        if (!cancelled) setCandidate(snapshot.exists() ? ({ id: snapshot.id, ...snapshot.data() } as Candidate) : null);
      })
      .catch(() => {
        // The letter still renders from the offer; only the address and title defaults are lost.
      });
    return () => {
      cancelled = true;
    };
  }, [candidateId]);

  const saved = useMemo(() => sanitizeOfferLetterEdition(offer?.letter), [offer?.letter]);
  const base = useMemo<OfferLetterEdition | null>(() => {
    if (!offer) return null;
    const edition = saved ?? defaultOfferLetterEdition(settings.offers.letter, offer, candidate, todayLetterDate());
    // A letter saved before it had its own joining date states the offer's.
    return edition.joiningDate ? edition : { ...edition, joiningDate: offer.joiningDate || '' };
  }, [offer, saved, settings.offers.letter, candidate]);
  const edition = edits ?? base;

  const letter = useMemo(
    () => (offer && edition ? renderOfferLetter(offerLetterFacts(offer, candidate, profile), edition) : null),
    [offer, edition, candidate, profile],
  );

  const mayHandleOffers =
    permissions.canViewSalary || permissions.can('Add', 'Offers') || permissions.can('Edit', 'Offers') || permissions.can('Send', 'Offers');
  const mayEdit = permissions.can('Add', 'Offers') || permissions.can('Edit', 'Offers') || permissions.can('Send', 'Offers');
  const locked = !offer || !OFFER_LETTER_EDITABLE_STATUSES.includes(offer.status);

  const save = async (): Promise<boolean> => {
    if (!actor || !edition || !offer) return false;
    setSaving(true);
    try {
      const { referenceNo } = await saveOfferLetter(offer.id, edition, actor, { companyShort: profile.shortName });
      setEdits(null);
      toast({ title: 'Letter saved', description: referenceNo });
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

  if (configLoading || !offerLoaded) return <HrLoader label="Loading the offer letter…" />;
  if (!mayHandleOffers) return <HrAccessDenied what="offer letters" />;
  if (!offer || !edition || !letter) {
    return <HrEmptyState title="Offer not found" description="It may have been removed, or the link is wrong." />;
  }

  return (
    <LetterWorkspace
      heading={`Offer letter · ${offer.candidateName}`}
      subheading={`${offer.offerNumber}${saved?.referenceNo ? ` · ${saved.referenceNo}` : ' · not saved yet'}`}
      status={
        <StatusBadge status={offer.status} tone={hrBadgeTone(offer.status)}>
          {hrStatusLabel(offer.status)}
        </StatusBadge>
      }
      back={back}
      letter={letter}
      edition={edition}
      editable={mayEdit && !locked}
      lockedNotice={
        locked ? (
          <HrAlertNotice tone="blue" title="Fixed">
            This offer has gone to the candidate, so its letter can no longer be changed.
          </HrAlertNotice>
        ) : undefined
      }
      dirty={edits !== null}
      saved={Boolean(saved)}
      saving={saving}
      onEdition={patch => setEdits({ ...edition, ...patch })}
      onSave={save}
      onResetTemplate={() =>
        // The wording from HR Settings; this letter keeps its own page setup.
        setEdits({ ...edition, template: { ...sanitizeOfferLetterTemplate(settings.offers.letter), page: edition.template.page } })
      }
      tokens={OFFER_LETTER_TOKENS}
      joiningDateTip="The day the candidate is to join — not the letter’s own date. Saving the letter also sets it on the offer, so joining is planned for the same day."
      joiningDateHint={offer.joiningDate ? { date: offer.joiningDate, label: 'the offer’s date' } : undefined}
    />
  );
}
