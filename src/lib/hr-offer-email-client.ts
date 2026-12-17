'use client';

/**
 * Asking the server to email an offer to the candidate. The mail transport's credentials are
 * server-only, so the browser cannot send it itself; `/api/hr/offer/email` builds and sends it and
 * records the outcome on the offer.
 */

import { auth } from './firebase';

export interface OfferEmailOutcome {
  sent: boolean;
  /** The address it went to, when sent. */
  to?: string;
  /** Why not, already written for a person. */
  error?: string;
}

/** Never throws: the offer is already sent, and a failed email must not undo that. */
export async function requestOfferEmail(offerId: string, to?: string): Promise<OfferEmailOutcome> {
  try {
    const user = auth.currentUser;
    if (!user) return { sent: false, error: 'Your session expired before the email could be sent. Sign in again and use Email.' };
    const response = await fetch('/api/hr/offer/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await user.getIdToken()}` },
      body: JSON.stringify({ offerId, ...(to ? { to } : {}) }),
    });
    const data = (await response.json().catch(() => ({}))) as { to?: unknown; error?: unknown };
    if (!response.ok) {
      return { sent: false, error: typeof data.error === 'string' ? data.error : `The server answered ${response.status}.` };
    }
    return { sent: true, to: typeof data.to === 'string' ? data.to : to };
  } catch (error) {
    console.error('[hr] Offer email could not be requested', error);
    return { sent: false, error: 'The email could not be sent — check the connection and use Email to try again.' };
  }
}
