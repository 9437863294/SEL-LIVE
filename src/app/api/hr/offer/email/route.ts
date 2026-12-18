import { NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import {
  AccessDeniedError,
  accessErrorResponse,
  authenticateAccess,
  requireAccess,
} from '@/lib/access-control-server';
import {
  companyContactLine,
  companyEmailSignature,
  companyLetterheadHtml,
  companyTaxLine,
  formatCompanyAddress,
  type CompanyProfile,
} from '@/lib/company-profile';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { HR_COLLECTIONS, type HrOffer } from '@/lib/hr-requirement';
import { buildOfferEmail, isEmailAddress, sanitizeOfferEmailSettings } from '@/lib/hr-offer-email';
import { letterheadImageType, letterPdfFileName, renderLetterPdf, type PdfLetterhead } from '@/lib/hr-offer-letter-pdf';
import { letterRunsText } from '@/lib/hr-offer-letter';
import { loadIssuedOfferLetter } from '@/lib/hr-offer-server';
import { sendEmail } from '@/lib/mail';
import { loadEmailLogo, mailAttachmentOf, publicEmailBase } from '@/lib/email-inline-images';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Offers the candidate can still be emailed about: sent, opened, or accepted (a copy for their records). */
const EMAILABLE_STATUSES: ReadonlyArray<HrOffer['status']> = ['SENT', 'VIEWED', 'ACCEPTED'];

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
async function pdfLetterhead(profile: CompanyProfile): Promise<PdfLetterhead> {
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

/** The public address of the app, for the portal link the email carries. */
function publicBaseUrl(request: Request): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL || process.env.APP_BASE_URL || '';
  const base = configured || new URL(request.url).origin;
  return base.replace(/\/+$/, '');
}

/**
 * `POST /api/hr/offer/email` — `{ offerId, to? }`: emails the candidate their offer — HR's message,
 * the button to the portal where they accept or decline, and the letter itself — through the app's
 * mail transport (SMTP, server-only credentials).
 *
 * Needs the module and Offers › Send, the right that sends the offer. The offer must already be
 * sent (that is what mints the portal link). The result — delivered or why not — is written on the
 * offer, so the Offers screen shows it to everyone, and into the HR activity trail.
 */
export async function POST(request: Request) {
  let context;
  try {
    context = await authenticateAccess(request);
    requireAccess(context, 'HR & Recruitment', 'View Module');
    requireAccess(context, 'HR & Recruitment.Offers', 'Send');
  } catch (error) {
    const { message, status } = accessErrorResponse(error);
    return NextResponse.json({ error: message }, { status });
  }

  try {
    const body = (await request.json().catch(() => null)) as { offerId?: unknown; to?: unknown } | null;
    const offerId = typeof body?.offerId === 'string' ? body.offerId.trim() : '';
    if (!offerId) throw new AccessDeniedError('Which offer?', 400);

    const db = getFirebaseAdminFirestore();
    const ref = db.collection(HR_COLLECTIONS.offers).doc(offerId);
    const snapshot = await ref.get();
    if (!snapshot.exists) throw new AccessDeniedError('Offer not found.', 404);
    const offer = { id: snapshot.id, ...snapshot.data() } as HrOffer & { id: string; isDeleted?: boolean };
    if (offer.isDeleted) throw new AccessDeniedError('This offer has been deleted.', 404);
    if (offer.organizationId && context.organizationId && offer.organizationId !== context.organizationId) {
      throw new AccessDeniedError('Offer not found.', 404);
    }
    if (!EMAILABLE_STATUSES.includes(offer.status) || !offer.portalToken) {
      throw new AccessDeniedError('Send the offer first; the email carries the link that sending creates.', 409);
    }

    const issued = await loadIssuedOfferLetter(db, offer);
    const requested = typeof body?.to === 'string' ? body.to.trim() : '';
    const to = requested || offer.sentToEmail || offer.candidateEmail || issued.candidate?.email || '';
    if (!to) throw new AccessDeniedError('The candidate has no email address. Add one to their record, or type it in.', 422);
    if (!isEmailAddress(to)) throw new AccessDeniedError(`“${to}” is not an email address.`, 422);

    const settings = sanitizeOfferEmailSettings(issued.settings?.offers?.email);
    const portalOn = issued.settings?.offers?.enableCandidatePortal !== false;
    // The letter as a PDF, attached: the same letter, on its own paper and margins.
    let attachments: Array<{ filename: string; content: Buffer; contentType: string }> = [];
    let pdfNote = '';
    if (settings.attachPdf) {
      try {
        const printsLetterhead = issued.letter.page?.printLetterhead !== false;
        const bytes = await renderLetterPdf(issued.letter, {
          letterhead: printsLetterhead ? await pdfLetterhead(issued.company) : null,
          title: `${issued.letter.title || 'Offer Letter'} — ${offer.candidateName}`,
          author: issued.company.legalName,
        });
        attachments = [
          {
            filename: letterPdfFileName(issued.letter.title || 'Offer Letter', offer.candidateName, letterRunsText(issued.letter.reference)),
            content: Buffer.from(bytes),
            contentType: 'application/pdf',
          },
        ];
      } catch (error) {
        // The email still goes — with the letter in its body and on the portal — and HR is told.
        console.error('[hr/offer/email] the letter PDF could not be made', error);
        pdfNote = 'The PDF could not be attached, so the letter went in the email body.';
      }
    }

    // The logo travels inside the email: a linked picture never shows in Gmail when the email was
    // sent from a developer PC (localhost), and Outlook hides linked pictures until allowed.
    const logo = await loadEmailLogo(issued.company.logoUrl, { bases: [publicEmailBase(), new URL(request.url).origin] });

    const email = buildOfferEmail({
      // A PDF that could not be made puts the letter in the body instead, so it always arrives.
      settings: { ...settings, includeLetter: settings.includeLetter || (settings.attachPdf && attachments.length === 0) },
      facts: issued.facts,
      edition: issued.edition,
      letter: issued.letter,
      offerLink: portalOn ? `${publicBaseUrl(request)}/offer/${offer.portalToken}` : null,
      signature: companyEmailSignature(issued.company),
      letterheadHtml: issued.letter.page?.printLetterhead === false ? '' : companyLetterheadHtml(issued.company),
      company: { name: issued.company.legalName || '', tagline: issued.company.tagline || '', logoUrl: logo.src },
    });

    const result = await sendEmail({
      to,
      attachments: [...attachments, ...(logo.image ? [mailAttachmentOf(logo.image)] : [])],
      cc: settings.cc.filter(address => address.toLowerCase() !== to.toLowerCase()),
      replyTo: settings.replyTo || undefined,
      subject: email.subject,
      html: email.html,
      text: email.text,
    });

    const activity = {
      organizationId: offer.organizationId || context.organizationId,
      entityType: 'offer',
      entityId: offer.id,
      requirementId: offer.requirementId || null,
      oldValue: null,
      userId: context.userId,
      userName: context.userName,
      remarks: '',
      createdAt: FieldValue.serverTimestamp(),
    };

    if (!result.success) {
      const reason = result.error || 'the mail server refused it';
      await ref.update({ emailError: String(reason).slice(0, 300), emailFailedAt: FieldValue.serverTimestamp() });
      await db.collection(HR_COLLECTIONS.activities).add({
        ...activity,
        action: 'Offer email failed',
        summary: `Offer email to ${to} failed: ${reason}`,
        newValue: { to },
      });
      return NextResponse.json({ error: `The email was not delivered: ${reason}` }, { status: 502 });
    }

    await ref.update({
      sentToEmail: to,
      emailSentAt: FieldValue.serverTimestamp(),
      emailSentByName: context.userName,
      emailCount: FieldValue.increment(1),
      emailError: FieldValue.delete(),
      emailFailedAt: FieldValue.delete(),
    });
    await db.collection(HR_COLLECTIONS.activities).add({
      ...activity,
      action: 'Offer emailed',
      summary: `${offer.offerNumber} emailed to ${to}${settings.cc.length ? ` (cc ${settings.cc.join(', ')})` : ''}`,
      newValue: { to },
    });

    return NextResponse.json({ ok: true, to, attached: attachments.length > 0, note: pdfNote || undefined });
  } catch (error) {
    if (error instanceof AccessDeniedError) {
      const { message, status } = accessErrorResponse(error);
      return NextResponse.json({ error: message }, { status });
    }
    console.error('[hr/offer/email] failed', error);
    return NextResponse.json({ error: 'The offer email could not be sent.' }, { status: 500 });
  }
}
