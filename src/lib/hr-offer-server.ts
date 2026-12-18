import type { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { companyContactLine, companyTaxLine, formatCompanyAddress, type CompanyProfile } from '@/lib/company-profile';
import { letterheadImageType, type PdfLetterhead } from '@/lib/hr-offer-letter-pdf';
import { getCompanyProfile } from '@/lib/company-profile-server';
import { HR_COLLECTIONS, type HrOffer, type HrSettings, type JoiningRecord } from '@/lib/hr-requirement';
import {
  DEFAULT_APPOINTMENT_LETTER_TEMPLATE,
  appointmentLetterFacts,
  appointmentLetterSource,
  defaultOfferLetterEdition,
  offerLetterFacts,
  renderOfferLetter,
  sanitizeOfferLetterEdition,
  sanitizeOfferLetterTemplate,
  todayLetterDate,
  type OfferLetterCandidate,
  type OfferLetterEdition,
  type OfferLetterFacts,
  type RenderedOfferLetter,
} from '@/lib/hr-offer-letter';

/**
 * An offer's letter as the candidate receives it, on the server (Admin SDK): the one HR saved — every
 * sent offer has one, sending fixes it — else the template's letter for offers sent before letters
 * existed. Shared by the candidate portal and the offer email, so both carry the same letter.
 */
export interface IssuedOfferLetter {
  letter: RenderedOfferLetter;
  edition: OfferLetterEdition;
  facts: OfferLetterFacts;
  settings: Partial<HrSettings> | null;
  candidate: (OfferLetterCandidate & { email?: string }) | null;
  company: CompanyProfile;
}

export async function loadIssuedOfferLetter(
  db: ReturnType<typeof getFirebaseAdminFirestore>,
  offer: HrOffer & { id: string },
): Promise<IssuedOfferLetter> {
  const [settingsSnapshot, candidateSnapshot, company] = await Promise.all([
    db.collection(HR_COLLECTIONS.settings).doc(offer.organizationId || 'default').get(),
    db.collection(HR_COLLECTIONS.candidates).doc(offer.candidateId).get(),
    getCompanyProfile(),
  ]);
  const candidate = (candidateSnapshot.exists ? candidateSnapshot.data() : null) as IssuedOfferLetter['candidate'];
  const settings = (settingsSnapshot.exists ? settingsSnapshot.data() : null) as Partial<HrSettings> | null;
  const sentOn = offer.sentAt?.toDate?.();
  const edition =
    sanitizeOfferLetterEdition(offer.letter) ??
    defaultOfferLetterEdition(sanitizeOfferLetterTemplate(settings?.offers?.letter), offer, candidate, todayLetterDate(sentOn || new Date()));
  const facts = offerLetterFacts(offer, candidate, company);
  return { letter: renderOfferLetter(facts, edition), edition, facts, settings, candidate, company };
}

/** The company logo for the PDF's letterhead: PNG or JPEG only, a few seconds at most, never fatal. */
async function fetchLogo(url: string | null): Promise<PdfLetterhead['logo']> {
  if (!url || !/^https:\/\//i.test(url)) return null;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) return null;
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length > 2_000_000) return null;
    const type = letterheadImageType(bytes);
    return type ? { bytes, type } : null;
  } catch {
    return null;
  }
}

/**
 * The letterhead the PDF draws: the company's name, tagline, address, tax and contact lines and logo,
 * laid out as Settings › Company Profile says. A custom (HTML) letterhead cannot be drawn in a PDF, so
 * it gets the same fields in the standard layout.
 */
export async function pdfLetterhead(profile: CompanyProfile): Promise<PdfLetterhead> {
  const design = profile.design.letterhead;
  return {
    name: profile.legalName,
    accentColor: design.accentColor,
    headerNote: design.headerNote,
    tagline: profile.tagline,
    details: [
      design.showAddress ? formatCompanyAddress(profile, { singleLine: true }) : '',
      companyTaxLine(profile),
      companyContactLine(profile),
    ].filter(Boolean),
    layout: design.layout,
    divider: design.divider,
    logo: design.showLogo ? await fetchLogo(profile.logoUrl) : null,
  };
}

/**
 * A joining's appointment letter as issued, on the server (Admin SDK): the one HR saved on the
 * joining (`appointmentLetter`; `saved` false when there is none yet, and the template's letter
 * stands in). Facts as the letter page states them (hr-offer-letter appointmentLetterFacts).
 */
export interface IssuedAppointmentLetter extends IssuedOfferLetter {
  saved: boolean;
  offer: (HrOffer & { id: string }) | null;
}

export async function loadIssuedAppointmentLetter(
  db: ReturnType<typeof getFirebaseAdminFirestore>,
  joining: JoiningRecord & { id: string },
): Promise<IssuedAppointmentLetter> {
  const [settingsSnapshot, candidateSnapshot, offerSnapshot, company] = await Promise.all([
    db.collection(HR_COLLECTIONS.settings).doc(joining.organizationId || 'default').get(),
    joining.candidateId ? db.collection(HR_COLLECTIONS.candidates).doc(joining.candidateId).get() : Promise.resolve(null),
    joining.offerId ? db.collection(HR_COLLECTIONS.offers).doc(joining.offerId).get() : Promise.resolve(null),
    getCompanyProfile(),
  ]);
  const candidate = (candidateSnapshot?.exists ? candidateSnapshot.data() : null) as IssuedOfferLetter['candidate'];
  const settings = (settingsSnapshot.exists ? settingsSnapshot.data() : null) as Partial<HrSettings> | null;
  const offer = offerSnapshot?.exists ? ({ id: offerSnapshot.id, ...offerSnapshot.data() } as HrOffer & { id: string }) : null;
  const savedEdition = sanitizeOfferLetterEdition(joining.appointmentLetter, DEFAULT_APPOINTMENT_LETTER_TEMPLATE);
  const edition =
    savedEdition ??
    defaultOfferLetterEdition(
      sanitizeOfferLetterTemplate(settings?.offers?.appointmentLetter, DEFAULT_APPOINTMENT_LETTER_TEMPLATE),
      appointmentLetterSource(joining, offer),
      candidate,
      todayLetterDate(),
    );
  const facts = appointmentLetterFacts(joining, offer, candidate, company);
  return { letter: renderOfferLetter(facts, edition), edition, facts, settings, candidate, company, saved: Boolean(savedEdition?.referenceNo), offer };
}
