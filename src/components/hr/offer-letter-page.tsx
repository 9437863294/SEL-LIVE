'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { doc, getDoc, onSnapshot } from 'firebase/firestore';
import { ArrowLeft, Loader2, PanelLeftClose, PanelLeftOpen, Printer, RotateCcw, Save } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { InfoTip } from '@/components/shared/info-tip';
import { StatusBadge } from '@/components/shared/status-badge';
import { useToast } from '@/hooks/use-toast';
import { useBackNavigation } from '@/hooks/use-back-navigation';
import { useCompanyProfile } from '@/hooks/use-company-profile';
import { db } from '@/lib/firebase';
import { HR_COLLECTIONS, hrStatusLabel, type Candidate, type HrOffer } from '@/lib/hr-requirement';
import {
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
import { OfferLetterDocument } from './offer-letter';
import { OfferLetterTextEditor } from './offer-letter-editor';
import { useHrConfig, useHrPermissions } from './use-hr-config';

/**
 * One offer's letter: shown on the company letterhead exactly as it prints, with an editor beside it
 * for this letter only — the candidate's title and address, the place of posting, the reporting
 * person, and any wording. Saving gives it its reference number; printing an unsaved letter saves it
 * first, so no letter leaves the office unnumbered. Once the offer is sent the letter is fixed.
 *
 * A `print` route, so the module chrome steps aside and the page prints as just the letter.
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
  const [showEditor, setShowEditor] = useState(true);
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
    return saved ?? defaultOfferLetterEdition(settings.offers.letter, offer, candidate, todayLetterDate());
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
  const editable = mayEdit && !locked;
  const dirty = edits !== null;

  const setEdition = (patch: Partial<OfferLetterEdition>) => {
    if (!edition) return;
    setEdits({ ...edition, ...patch });
  };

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

  const print = async () => {
    if (editable && (dirty || !saved)) {
      const ok = await save();
      if (!ok) return;
      // Let the saved reference number render before the print dialog takes its snapshot.
      await new Promise(resolve => setTimeout(resolve, 400));
    }
    window.print();
  };

  if (configLoading || !offerLoaded) return <HrLoader label="Loading the offer letter…" />;
  if (!mayHandleOffers) return <HrAccessDenied what="offer letters" />;
  if (!offer || !edition || !letter) {
    return <HrEmptyState title="Offer not found" description="It may have been removed, or the link is wrong." />;
  }

  return (
    <div className="min-h-screen bg-slate-100 print:min-h-0 print:bg-white">
      <style>{'@media print { @page { size: A4; } }'}</style>

      {/* Toolbar — screen only. */}
      <div className="sticky top-0 z-20 flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white/95 px-3 py-2 backdrop-blur print:hidden sm:px-4">
        <Button asChild size="icon" variant="ghost" className="h-8 w-8" aria-label={back.label} title={back.label}>
          <Link href={back.href} onClick={back.onClick}>
            <ArrowLeft className="h-4 w-4" />
          </Link>
        </Button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-slate-800">Offer letter · {offer.candidateName}</p>
          <p className="truncate text-xs text-muted-foreground">
            {offer.offerNumber}
            {saved?.referenceNo ? ` · ${saved.referenceNo}` : ' · not saved yet'}
          </p>
        </div>
        <StatusBadge status={offer.status} tone={hrBadgeTone(offer.status)}>
          {hrStatusLabel(offer.status)}
        </StatusBadge>
        {editable && (
          <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setShowEditor(value => !value)}>
            {showEditor ? <PanelLeftClose className="h-3.5 w-3.5" /> : <PanelLeftOpen className="h-3.5 w-3.5" />}
            {showEditor ? 'Hide editor' : 'Edit letter'}
          </Button>
        )}
        {editable && (
          <Button size="sm" variant="outline" className="gap-1.5" disabled={saving || (!dirty && Boolean(saved))} onClick={() => void save()}>
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Save
          </Button>
        )}
        <Button size="sm" className="gap-1.5" disabled={saving} onClick={() => void print()}>
          <Printer className="h-3.5 w-3.5" /> Print / PDF
        </Button>
      </div>

      <div className="flex flex-col gap-4 p-3 sm:p-4 lg:flex-row lg:items-start print:block print:p-0">
        {editable && showEditor && (
          <aside className="w-full shrink-0 space-y-4 rounded-lg border border-slate-200 bg-white p-4 print:hidden lg:sticky lg:top-16 lg:max-h-[calc(100vh-5rem)] lg:w-[28rem] lg:overflow-y-auto">
            {dirty && (
              <HrAlertNotice tone="amber" title="Unsaved changes">
                Save to keep them; printing saves them too.
              </HrAlertNotice>
            )}

            <div className="space-y-3">
              <p className="text-sm font-semibold text-slate-800">This letter</p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="min-w-0">
                  <div className="flex h-4 items-center gap-1">
                    <Label className="text-xs">Reference number</Label>
                    <InfoTip label="About the reference number">
                      Leave blank and the next number of the series is given when the letter is saved. Type one to use your own.
                    </InfoTip>
                  </div>
                  <Input value={edition.referenceNo} placeholder="Given on save" onChange={event => setEdition({ referenceNo: event.target.value })} />
                </div>
                <div className="min-w-0">
                  <div className="flex h-4 items-center">
                    <Label className="text-xs">Letter date</Label>
                  </div>
                  <Input type="date" value={edition.letterDate} onChange={event => setEdition({ letterDate: event.target.value })} />
                </div>
                <div className="min-w-0">
                  <div className="flex h-4 items-center gap-1">
                    <Label className="text-xs">Candidate’s title</Label>
                    <InfoTip label="About the title">Mr, Ms, Dr… — leave blank for none.</InfoTip>
                  </div>
                  <Input value={edition.candidateTitle} list="offer-letter-titles" onChange={event => setEdition({ candidateTitle: event.target.value })} />
                  <datalist id="offer-letter-titles">
                    <option value="Mr" />
                    <option value="Ms" />
                    <option value="Mrs" />
                    <option value="Dr" />
                  </datalist>
                </div>
                <div className="min-w-0">
                  <div className="flex h-4 items-center">
                    <Label className="text-xs">Place of posting</Label>
                  </div>
                  <Input value={edition.workLocation} placeholder="e.g. Site Office" onChange={event => setEdition({ workLocation: event.target.value })} />
                </div>
                <div className="min-w-0 sm:col-span-2">
                  <div className="flex h-4 items-center">
                    <Label className="text-xs">Reports to</Label>
                  </div>
                  <Input value={edition.reportingTo} onChange={event => setEdition({ reportingTo: event.target.value })} />
                </div>
                <div className="min-w-0 sm:col-span-2">
                  <div className="flex h-4 items-center gap-1">
                    <Label className="text-xs">Candidate’s address</Label>
                    <InfoTip label="About the address">
                      One line each. Filled in from the candidate’s record when it has an address; a change here stays on this letter.
                    </InfoTip>
                  </div>
                  <Textarea rows={3} value={edition.candidateAddress} onChange={event => setEdition({ candidateAddress: event.target.value })} />
                </div>
              </div>
            </div>

            <div className="space-y-3 border-t border-slate-100 pt-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-semibold text-slate-800">Wording</p>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 gap-1.5"
                  onClick={() => setEdition({ template: sanitizeOfferLetterTemplate(settings.offers.letter) })}
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Use the current template
                </Button>
              </div>
              <OfferLetterTextEditor template={edition.template} onChange={template => setEdition({ template })} />
            </div>
          </aside>
        )}

        <div className="min-w-0 flex-1">
          {locked && (
            <div className="mx-auto mb-3 max-w-[210mm] print:hidden">
              <HrAlertNotice tone="blue" title="Fixed">
                This offer has gone to the candidate, so its letter can no longer be changed.
              </HrAlertNotice>
            </div>
          )}
          <div className="mx-auto max-w-[210mm] bg-white p-[14mm] shadow-md print:max-w-none print:p-0 print:shadow-none">
            <OfferLetterDocument letter={letter} />
          </div>
        </div>
      </div>
    </div>
  );
}
