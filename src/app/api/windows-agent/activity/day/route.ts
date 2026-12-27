import { AccessDeniedError, accessErrorResponse, authenticateAccess } from '@/lib/access-control-server';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { isIsoDate } from '@/lib/office-hub-time';
import { WINDOWS_AGENT_COLLECTIONS, windowsAgentIds } from '@/lib/windows-agent';
import { reaches, scopeOf, viewerOf } from '@/lib/windows-agent-admin';
import { loadWindowsAgentSettings } from '@/lib/windows-agent-server';

export const runtime = 'nodejs';

const MAX_SPANS = 3000;

/**
 * GET /api/windows-agent/activity/day?userId=…&workDate=…
 *
 * One person's recorded stretches for one day, for a manager the database rules turn away.
 *
 * A stretch carries no department, so the rules look the person up in `users` — and an account
 * created in this application has none there: it is kept with the access grant, which rules cannot
 * search by person. The day's own record does carry the department it was filed under, and that is
 * the test applied here: whoever may see the day in the attendance list may see how it was spent.
 */
export async function GET(request: Request) {
  try {
    const actor = await authenticateAccess(request);
    const params = new URL(request.url).searchParams;
    const userId = (params.get('userId') || '').trim();
    const workDate = (params.get('workDate') || '').trim();
    if (!userId || userId.includes('/') || !isIsoDate(workDate)) throw new AccessDeniedError('A person and a date are required.', 400);

    const firestore = getFirebaseAdminFirestore();
    const [{ employeeSelfViewEnabled }, day] = await Promise.all([
      loadWindowsAgentSettings(),
      firestore.collection(WINDOWS_AGENT_COLLECTIONS.dailyActivity).doc(windowsAgentIds.dailyActivity(userId, workDate)).get(),
    ]);
    const scope = scopeOf(viewerOf(actor, employeeSelfViewEnabled));
    if (!reaches(scope, { userId, departmentId: day.exists ? day.data()?.departmentId ?? null : null })) {
      throw new AccessDeniedError('You do not have access to this person’s activity.', 403);
    }

    // Two equalities, sorted here, so it does not depend on an index having been created.
    const spans = await firestore
      .collection(WINDOWS_AGENT_COLLECTIONS.activityEvents)
      .where('userId', '==', userId)
      .where('workDate', '==', workDate)
      .limit(MAX_SPANS)
      .get();
    const events = spans.docs
      .map((doc) => ({ id: doc.id, ...doc.data() }) as { id: string; startedAt?: string })
      .sort((left, right) => String(left.startedAt).localeCompare(String(right.startedAt)));
    return Response.json({ events }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const { message, status } = accessErrorResponse(error);
    return Response.json({ error: message }, { status });
  }
}
