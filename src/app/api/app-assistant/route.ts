import { NextResponse } from 'next/server';
import { AccessDeniedError, accessErrorResponse, authenticateAccessViewingAs } from '@/lib/access-control-server';
import { ACTIVITY_MODULES } from '@/lib/activity-modules';
import { logServerActivity, requestProvenance } from '@/lib/activity-logger-server';
import { QUESTION_MAX, sanitizeHistory, sanitizePage } from '@/lib/app-guide/assistant';
import { appAssistantConfigured, assistantOpenTo, canAskAboutRecords, openQuestion, questionsLeft, readAppAssistantSettings } from '@/lib/app-guide/assistant-server';
import { HrAiError } from '@/lib/hr-ai-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 180;

const NO_STORE = { 'Cache-Control': 'private, no-store' };

function described(error: unknown): { message: string; status: number } {
  if (error instanceof HrAiError) return { message: error.message, status: error.status };
  return accessErrorResponse(error);
}

function failure(error: unknown): NextResponse {
  const { message, status } = described(error);
  return NextResponse.json({ error: message }, { status, headers: NO_STORE });
}

/**
 * Who is asking, honouring Switch User. A question changes nothing, so it is checked as a read:
 * the same check on a POST would refuse an administrator who is viewing as somebody else.
 */
const asker = (request: Request) => authenticateAccessViewingAs(new Request(request.url, { headers: request.headers }));

/** `GET` — whether this person has the assistant, whether AI answers are on, whether they may use records, and the questions left today. */
export async function GET(request: Request) {
  try {
    const context = await asker(request);
    const settings = await readAppAssistantSettings();
    const available = assistantOpenTo(context, settings);
    const ai = available && settings.aiAnswers && appAssistantConfigured();
    return NextResponse.json(
      {
        available,
        ai,
        records: ai && canAskAboutRecords(context, settings),
        left: ai ? await questionsLeft(context.viewedBy?.userId ?? context.userId, settings.dailyLimit) : 0,
      },
      { headers: NO_STORE },
    );
  } catch (error) {
    return failure(error);
  }
}

/**
 * `POST { question, history, page }` — anyone who has the assistant. Answers as lines of JSON while it works:
 * `{ step }` for each lookup, then one `{ answer }` or `{ error }`. A question that may not be asked is
 * an ordinary error response instead.
 */
export async function POST(request: Request) {
  try {
    const context = await asker(request);
    const body = (await request.json().catch(() => null)) as { question?: unknown; history?: unknown; page?: unknown } | null;
    const question = typeof body?.question === 'string' ? body.question.trim() : '';
    if (!question) throw new AccessDeniedError('Type a question first.', 400);
    if (question.length > QUESTION_MAX) throw new AccessDeniedError(`Keep the question under ${QUESTION_MAX} characters.`, 400);

    const answer = await openQuestion({
      asker: context,
      countFor: context.viewedBy?.userId ?? context.userId,
      question,
      history: sanitizeHistory(body?.history),
      page: sanitizePage(body?.page),
    });

    const encoder = new TextEncoder();
    const lines = new ReadableStream<Uint8Array>({
      async start(controller) {
        let open = true;
        const say = (line: unknown) => {
          if (!open) return;
          // The person may have closed the page; the answer is then finished for nobody.
          try { controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`)); } catch { open = false; }
        };
        try {
          const { reply, recordsRead } = await answer((step) => say({ step }));
          say({ answer: reply });
          // Which kinds of records were read, never the question or what was found.
          if (recordsRead.length) {
            await logServerActivity({
              userId: context.viewedBy?.userId ?? context.userId,
              userName: context.viewedBy?.userName ?? context.userName,
              module: ACTIVITY_MODULES.SETTINGS,
              action: 'App Assistant Read Records',
              source: 'api',
              details: { records: recordsRead, ...(context.viewedBy ? { viewingAs: context.userName } : {}) },
              ...requestProvenance(request),
            }).catch(() => undefined);
          }
        } catch (error) {
          const { message, status } = described(error);
          if (status >= 500) console.error('[app assistant]', error);
          say({ error: message });
        } finally {
          if (open) try { controller.close(); } catch { /* already closed */ }
        }
      },
    });
    return new Response(lines, { headers: { ...NO_STORE, 'Content-Type': 'application/x-ndjson; charset=utf-8', 'X-Accel-Buffering': 'no' } });
  } catch (error) {
    return failure(error);
  }
}
