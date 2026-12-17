'use client';

import { useMemo } from 'react';
import { Loader2, RotateCcw, Save } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useCompanyProfile } from '@/hooks/use-company-profile';
import {
  APPOINTMENT_LETTER_TOKENS,
  DEFAULT_APPOINTMENT_LETTER_TEMPLATE,
  DEFAULT_LETTER_PAGE,
  DEFAULT_OFFER_LETTER_TEMPLATE,
  OFFER_LETTER_TOKENS,
  formatLetterReference,
  letterFinancialYear,
  renderOfferLetter,
  todayLetterDate,
  type OfferLetterFacts,
  type OfferLetterTemplate,
} from '@/lib/hr-offer-letter';
import { HrSection } from './hr-ui';
import { OfferLetterDocument } from './offer-letter';
import { LetterPageSetupEditor, OfferLetterFormatEditor, OfferLetterTextEditor } from './offer-letter-editor';

/**
 * HR Settings › Offer letter and › Appointment letter: the template every such letter starts from,
 * with its page setup and a live preview on sample figures. The letterhead itself (logo, address,
 * certification marks) is the company's, from Settings › Company Profile, so every document of the
 * company carries the same one.
 */
export function HrOfferLetterSettings({
  template,
  onChange,
  canEdit,
  saving,
  onSave,
  kind = 'offer',
}: {
  template: OfferLetterTemplate;
  onChange: (template: OfferLetterTemplate) => void;
  canEdit: boolean;
  saving: boolean;
  onSave: () => void;
  kind?: 'offer' | 'appointment';
}) {
  const { profile } = useCompanyProfile();
  const appointment = kind === 'appointment';
  const shippedTemplate = appointment ? DEFAULT_APPOINTMENT_LETTER_TEMPLATE : DEFAULT_OFFER_LETTER_TEMPLATE;
  const noun = appointment ? 'appointment letter' : 'offer’s letter';

  const preview = useMemo(() => {
    const letterDate = todayLetterDate();
    const joining = new Date();
    joining.setDate(joining.getDate() + 14);
    const facts: OfferLetterFacts = {
      offerNumber: 'HR-OFR-0000-00001',
      candidateName: 'Candidate Name',
      candidateMobile: '9XXXXXXXXX',
      candidateEmail: 'candidate@example.com',
      designation: 'Site Supervisor (Project)',
      jobTitle: 'Site Supervisor (Project)',
      grade: 'S1',
      department: 'Projects',
      project: 'Sample Project',
      employmentType: 'Permanent',
      joiningDate: todayLetterDate(joining),
      validUntil: '',
      annualCtc: 342_000,
      joiningBonus: 0,
      probationMonths: 6,
      companyName: profile.legalName,
      companyShort: profile.shortName,
      employeeCode: 'EMP0123',
      offerReferenceNo: `${profile.shortName || 'SEL'}/${letterFinancialYear(letterDate)}/HR/424`,
      offerLetterDate: letterDate,
      joiningNumber: 'HR-JN-0000-00001',
    };
    return renderOfferLetter(facts, {
      referenceNo: formatLetterReference(template.referenceFormat, {
        companyShort: profile.shortName,
        financialYear: letterFinancialYear(letterDate),
        sequence: template.referenceStartAt,
        offerNumber: facts.offerNumber,
      }),
      letterDate,
      joiningDate: '',
      candidateTitle: 'Mr',
      candidateAddress: 'House / street\nTown, District, State, PIN',
      workLocation: 'Site Office',
      reportingTo: 'Reporting Person',
      template,
    });
  }, [template, profile]);

  const saveButton = canEdit ? (
    <Button size="sm" onClick={onSave} disabled={saving} className="gap-1.5">
      {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Save
    </Button>
  ) : null;

  return (
    <div className="grid grid-cols-1 gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-3">
        <HrSection
          title="Numbering and format"
          tip={
            appointment
              ? 'Each appointment letter gets the next number of its own series (apart from the offer letters) when it is first saved. In the format, {offerNumber} stands for the joining number.'
              : "Each offer's letter gets the next reference number of its financial year when it is first saved, or when the offer is sent."
          }
          actions={saveButton}
        >
          <OfferLetterFormatEditor template={template} onChange={onChange} disabled={!canEdit} />
        </HrSection>

        <HrSection
          title="Page setup"
          tip={`The paper, margins and text size every ${noun} starts with. One letter's page setup can still be changed from its own page.`}
          actions={
            canEdit ? (
              <Button size="sm" variant="ghost" className="h-7 gap-1.5" onClick={() => onChange({ ...template, page: DEFAULT_LETTER_PAGE })}>
                <RotateCcw className="h-3.5 w-3.5" /> Standard
              </Button>
            ) : null
          }
        >
          <LetterPageSetupEditor page={template.page} onChange={page => onChange({ ...template, page })} disabled={!canEdit} />
        </HrSection>

        <HrSection
          title="Letter text"
          tip={
            appointment
              ? 'Every appointment letter starts from this text. HR can still change one letter from the joining screen without touching this template.'
              : "Every offer's letter starts from this text. HR can still change one offer's letter before it is sent, without touching this template."
          }
          actions={
            canEdit ? (
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-1.5"
                  // The wording only: the numbering and format above stay as HR set them.
                  onClick={() => {
                    const shipped = shippedTemplate;
                    onChange({
                      ...template,
                      title: shipped.title,
                      salutation: shipped.salutation,
                      opening: shipped.opening,
                      clauses: shipped.clauses,
                      closing: shipped.closing,
                      signOff: shipped.signOff,
                      signatoryName: shipped.signatoryName,
                      signatoryTitle: shipped.signatoryTitle,
                      acceptance: shipped.acceptance,
                    });
                  }}
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Shipped text
                </Button>
                {saveButton}
              </div>
            ) : null
          }
        >
          <OfferLetterTextEditor
            template={template}
            onChange={onChange}
            disabled={!canEdit}
            tokens={appointment ? APPOINTMENT_LETTER_TOKENS : OFFER_LETTER_TOKENS}
          />
        </HrSection>
      </div>

      <div className="min-w-0">
        <div className="xl:sticky xl:top-4">
          <HrSection title="Preview" tip="Sample figures. The letterhead is the one set in Settings › Company Profile.">
            <div className="max-h-[80vh] overflow-y-auto rounded-md border border-slate-200 bg-white p-5 shadow-inner">
              <OfferLetterDocument letter={preview} />
            </div>
          </HrSection>
        </div>
      </div>
    </div>
  );
}
