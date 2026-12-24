import { NextResponse } from 'next/server';
import { accessErrorResponse, authenticateAccess, requireAccess } from '@/lib/access-control-server';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { hrAiConfigured } from '@/lib/hr-ai-server';
import { loadHrServerSettings } from '@/lib/hr-settings-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `GET /api/hr/ai/status` — whether the server can reach Claude (its API key is set) and which AI
 * features are switched on, for the screens to show or hide their AI buttons. Never the key itself.
 */
export async function GET(request: Request) {
  try {
    const context = await authenticateAccess(request);
    requireAccess(context, 'HR & Recruitment', 'View Module');
    const settings = await loadHrServerSettings(getFirebaseAdminFirestore(), context.organizationId);
    const configured = hrAiConfigured();
    return NextResponse.json({
      configured,
      resumeScanning: configured && settings.general.resumeScanning,
      jdDrafting: configured && settings.ai.jdDrafting,
      resumeAnalysis: configured && settings.ai.resumeAnalysis,
      screeningQuestionDrafting: configured && settings.ai.screeningQuestionDrafting,
    });
  } catch (error) {
    const { message, status } = accessErrorResponse(error);
    return NextResponse.json({ error: message }, { status });
  }
}
