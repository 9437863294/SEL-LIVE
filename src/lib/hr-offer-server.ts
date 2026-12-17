import type { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import type { CompanyProfile } from '@/lib/company-profile';
import { getCompanyProfile } from '@/lib/company-profile-server';
import { HR_COLLECTIONS, type HrOffer, type HrSettings } from '@/lib/hr-requirement';
import {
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
