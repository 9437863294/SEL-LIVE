import { NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import {
  AccessDeniedError,
  accessErrorResponse,
  authenticateAccess,
  requireAccess,
  requireAnyAccess,
} from '@/lib/access-control-server';
import { companyEmailSignature, companyLetterheadHtml } from '@/lib/company-profile';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { APPOINTMENT_LETTER_CLOSED_STATUSES, HR_COLLECTIONS, type JoiningRecord } from '@/lib/hr-requirement';
import { buildOfferEmail, isEmailAddress, sanitizeAppointmentEmailSettings } from '@/lib/hr-offer-email';
import { letterPdfFileName, renderLetterPdf } from '@/lib/hr-offer-letter-pdf';
import { letterRunsText } from '@/lib/hr-offer-letter';
import { loadIssuedAppointmentLetter, pdfLetterhead } from '@/lib/hr-offer-server';
import { sendEmail } from '@/lib/mail';
import { recordHrActivity, refererPath } from '@/lib/hr-activity-server';
import { loadEmailLogo, mailAttachmentOf, publicEmailBase } from '@/lib/email-inline-images';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Those who act on a joining record may email its appointment letter — the rights the letter page edits with. */
const JOINING_RIGHTS = ['Confirm Joining', 'Postpone', 'Mark Not Joined', 'Manage Onboarding', 'Create Employee'] as const;

/**
 * `POST /api/hr/appointment/email` — `{ joiningId, to? }`: emails the candidate their appointment
 * letter — HR's message (HR Settings › Appointment letter › Appointment letter email) and the letter
 * as a PDF — in the full-width design with the company logo, through the app's mail transport.
 *
 * The letter must be saved first (saving gives it its reference number). The result — delivered or
 * why not — is written on the joining record and into the HR activity trail.
 */
export async function POST(request: Request) {
  let context;
  try {
    context = await authenticateAccess(request);
    requireAccess(context, 'HR & Recruitment', 'View Module');
    requireAnyAccess(
      context,
      JOINING_RIGHTS.map(action => ({ resource: 'HR & Recruitment.Joining', action })),
    );
  } catch (error) {
    const { message, status } = accessErrorResponse(error);
    return NextResponse.json({ error: message }, { status });
  }

  try {
    const body = (await request.json().catch(() => null)) as { joiningId?: unknown; to?: unknown } | null;
    const joiningId = typeof body?.joiningId === 'string' ? body.joiningId.trim() : '';
    if (!joiningId) throw new AccessDeniedError('Which joining?', 400);

    const db = getFirebaseAdminFirestore();
    const ref = db.collection(HR_COLLECTIONS.joiningRecords).doc(joiningId);
    const snapshot = await ref.get();
    if (!snapshot.exists) throw new AccessDeniedError('Joining record not found.', 404);
    const joining = { id: snapshot.id, ...snapshot.data() } as JoiningRecord & { id: string; isDeleted?: boolean };
    if (joining.isDeleted) throw new AccessDeniedError('This joining record has been deleted.', 404);
    if (joining.organizationId && context.organizationId && joining.organizationId !== context.organizationId) {
      throw new AccessDeniedError('Joining record not found.', 404);
    }
    if (APPOINTMENT_LETTER_CLOSED_STATUSES.includes(joining.status)) {
      throw new AccessDeniedError('The candidate did not join, so no appointment letter can be sent.', 409);
    }

    const issued = await loadIssuedAppointmentLetter(db, joining);
    if (!issued.saved) {
      throw new AccessDeniedError('Save the appointment letter first — saving gives it its reference number.', 409);
    }

    const requested = typeof body?.to === 'string' ? body.to.trim() : '';
    const to = requested || joining.appointmentEmailSentTo || issued.offer?.sentToEmail || issued.offer?.candidateEmail || issued.candidate?.email || '';
    if (!to) throw new AccessDeniedError('The candidate has no email address. Add one to their record, or type it in.', 422);
    if (!isEmailAddress(to)) throw new AccessDeniedError(`“${to}” is not an email address.`, 422);

    const settings = sanitizeAppointmentEmailSettings(issued.settings?.offers?.appointmentEmail);
    let attachments: Array<{ filename: string; content: Buffer; contentType: string }> = [];
    let pdfNote = '';
    if (settings.attachPdf) {
      try {
        const printsLetterhead = issued.letter.page?.printLetterhead !== false;
        const bytes = await renderLetterPdf(issued.letter, {
          letterhead: printsLetterhead ? await pdfLetterhead(issued.company) : null,
          title: `${issued.letter.title || 'Appointment Letter'} — ${joining.candidateName}`,
          author: issued.company.legalName,
        });
        attachments = [
          {
            filename: letterPdfFileName(issued.letter.title || 'Appointment Letter', joining.candidateName, letterRunsText(issued.letter.reference)),
            content: Buffer.from(bytes),
            contentType: 'application/pdf',
          },
        ];
      } catch (error) {
        // The email still goes — with the letter in its body — and HR is told.
        console.error('[hr/appointment/email] the letter PDF could not be made', error);
        pdfNote = 'The PDF could not be attached, so the letter went in the email body.';
      }
    }

    // The logo travels inside the email (a linked one never shows in Gmail when sent from localhost).
    const logo = await loadEmailLogo(issued.company.logoUrl, { bases: [publicEmailBase(), new URL(request.url).origin] });
    const email = buildOfferEmail({
      kind: 'appointment',
      // A PDF that could not be made puts the letter in the body instead, so it always arrives.
      settings: { ...settings, includeLetter: settings.includeLetter || (settings.attachPdf && attachments.length === 0) },
      facts: issued.facts,
      edition: issued.edition,
      letter: issued.letter,
      offerLink: null,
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

    // HR's trail and the central audit trail together (hr-activity-server.ts).
    const activity = {
      organizationId: joining.organizationId || context.organizationId,
      entityType: 'joining' as const,
      entityId: joining.id,
      requirementId: joining.requirementId || null,
      actor: { userId: context.userId, userName: context.userName },
      recordRef: issued.edition.referenceNo || joining.joiningNumber || null,
      pagePath: refererPath(request),
    };

    if (!result.success) {
      const reason = result.error || 'the mail server refused it';
      await ref.update({ appointmentEmailError: String(reason).slice(0, 300) });
      await recordHrActivity(db, {
        ...activity,
        action: 'Appointment letter email failed',
        summary: `Appointment letter email to ${to} failed: ${reason}`,
        newValue: { to },
      });
      return NextResponse.json({ error: `The email was not delivered: ${reason}` }, { status: 502 });
    }

    await ref.update({
      appointmentEmailSentTo: to,
      appointmentEmailSentAt: FieldValue.serverTimestamp(),
      appointmentEmailSentByName: context.userName,
      appointmentEmailCount: FieldValue.increment(1),
      appointmentEmailError: FieldValue.delete(),
    });
    await recordHrActivity(db, {
      ...activity,
      action: 'Appointment letter emailed',
      summary: `${issued.edition.referenceNo || joining.joiningNumber} emailed to ${to}${settings.cc.length ? ` (cc ${settings.cc.join(', ')})` : ''}`,
      newValue: { to },
    });

    return NextResponse.json({ ok: true, to, attached: attachments.length > 0, note: pdfNote || undefined });
  } catch (error) {
    if (error instanceof AccessDeniedError) {
      const { message, status } = accessErrorResponse(error);
      return NextResponse.json({ error: message }, { status });
    }
    console.error('[hr/appointment/email] failed', error);
    return NextResponse.json({ error: 'The appointment letter email could not be sent.' }, { status: 500 });
  }
}
