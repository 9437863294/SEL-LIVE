import { defineHrForm, type HrFormDef } from '../hr-field-control';

/**
 * The forms of `src/components/hr/offer-panel.tsx`. Keys are the dialogs' own state keys.
 *
 * Locked: what `createOffer`, `rejectOffer` and `withdrawOffer` refuse to save without — the offered
 * CTC (the figure the compensation gate checks), the joining date, and the reasons for a decline or a
 * withdrawal.
 */
export const OFFER_FORM = defineHrForm({
  key: 'offer',
  title: 'Offer',
  where: 'Offer Management › Create offer',
  fields: [
    {
      key: 'offeredCtc',
      label: 'Offered CTC (annual)',
      locked: true,
      note: 'Left blank, the approved CTC is offered. Checked against the approved compensation before the offer can be created.',
    },
    { key: 'joiningDate', label: 'Joining date', locked: true, note: 'Prefilled from the selection proposal.' },
    { key: 'validUntil', label: 'Valid until', note: 'Left blank, the offer runs for the default validity set under Offer settings.' },
    { key: 'probationMonths', label: 'Probation (months)', note: 'Defaults to 6 months, also when hidden.' },
    { key: 'joiningBonus', label: 'Joining bonus' },
    { key: 'employmentConditions', label: 'Employment conditions' },
  ],
});

export type OfferFieldKey = (typeof OFFER_FORM.fields)[number]['key'];

/** HR recording the candidate's acceptance. Creates the joining record and the document checklist. */
export const OFFER_ACCEPTANCE_FORM = defineHrForm({
  key: 'offerAcceptance',
  title: 'Offer acceptance',
  where: 'Offer Management › Accepted',
  fields: [
    {
      key: 'joiningDate',
      label: 'Confirmed joining date',
      noRequired: true,
      note: 'Defaults to the joining date on the offer, also when hidden.',
    },
    { key: 'declaration', label: 'Acceptance declaration', note: 'How the acceptance was received.' },
    {
      key: 'signedOfferUrl',
      label: 'Signed offer copy URL',
      note: 'Always shown and required while Offer settings › “Require a signed copy before recording an acceptance” is on.',
    },
  ],
});

export type OfferAcceptanceFieldKey = (typeof OFFER_ACCEPTANCE_FORM.fields)[number]['key'];

export const OFFER_DECLINE_FORM = defineHrForm({
  key: 'offerDecline',
  title: 'Offer declined',
  where: 'Offer Management › Declined',
  fields: [
    { key: 'reason', label: 'Reason given by the candidate', locked: true, note: 'Recorded as the reason the candidate left the pipeline.' },
  ],
});

export const OFFER_WITHDRAWAL_FORM = defineHrForm({
  key: 'offerWithdrawal',
  title: 'Withdraw offer',
  where: 'Offer Management › Withdraw',
  fields: [{ key: 'reason', label: 'Reason for withdrawal', locked: true }],
});

/** The forms of `src/components/hr/offer-panel.tsx`. */
export const OFFER_FORMS: HrFormDef[] = [OFFER_FORM, OFFER_ACCEPTANCE_FORM, OFFER_DECLINE_FORM, OFFER_WITHDRAWAL_FORM];
