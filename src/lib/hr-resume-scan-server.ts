import 'server-only';

import Anthropic from '@anthropic-ai/sdk';
import JSZip from 'jszip';
import type { HrResumeContentType } from '@/lib/hr-resume';
import {
  RESUME_SCAN_SCHEMA,
  RESUME_SCAN_SYSTEM,
  resumeScanInstruction,
  sanitizeResumeScan,
  wordXmlToText,
  type ResumeScanResult,
} from '@/lib/hr-resume-scan';

/**
 * Reads a stored resume with Claude and returns the form fields it states (src/lib/hr-resume-scan.ts
 * says which and how they are checked). Called only by `POST /api/hr/resumes/scan`.
 *
 * The key is the server's ANTHROPIC_API_KEY (.env.local here, an App Hosting secret in production);
 * it never reaches the browser.
 */

/** A refusal the screen can show as it is. */
export class ResumeScanError extends Error {
  readonly status: number;

  constructor(message: string, status = 422) {
    super(message);
    this.status = status;
  }
}

const MODEL = 'claude-opus-5-6';

/** Whether this server can scan at all: the key is set. */
export const resumeScanConfigured = () => Boolean(process.env.ANTHROPIC_API_KEY?.trim());

let client: Anthropic | null = null;
const anthropic = () => (client ??= new Anthropic({ timeout: 120_000, maxRetries: 1 }));

/** The resume as Claude reads it: a PDF as a document, a Word file as its text. */
async function resumeContent(bytes: Uint8Array, contentType: HrResumeContentType): Promise<Anthropic.Beta.BetaContentBlockParam> {
  if (contentType === 'application/pdf') {
    return {
      type: 'document',
      source: { type: 'base64', media_type: 'application/pdf', data: Buffer.from(bytes).toString('base64') },
    };
  }
  if (contentType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
    const zip = await JSZip.loadAsync(bytes).catch(() => null);
    const xml = await zip?.file('word/document.xml')?.async('string');
    const text = xml ? wordXmlToText(xml) : '';
    if (!text) throw new ResumeScanError('This Word file has no readable text. Save it as a PDF and scan that.');
    return { type: 'document', source: { type: 'text', media_type: 'text/plain', data: text } };
  }
  throw new ResumeScanError('Old Word (.doc) files cannot be scanned. Save the resume as a PDF or .docx and scan that.');
}

export async function scanResume(input: {
  bytes: Uint8Array;
  contentType: HrResumeContentType;
  /** Today's date, YYYY-MM-DD, for working out experience from dated jobs. */
  today: string;
  masters?: { designations?: string[]; qualifications?: string[]; skills?: string[] };
}): Promise<ResumeScanResult> {
  if (!resumeScanConfigured()) {
    throw new ResumeScanError('Resume scanning is not set up on this server yet (the Claude API key is missing).', 503);
  }
  const document = await resumeContent(input.bytes, input.contentType);

  const ask = () =>
    anthropic().beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      // A declined request is re-run on the fallback model the API picks, inside the same call.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: RESUME_SCAN_SCHEMA } },
      system: RESUME_SCAN_SYSTEM,
      messages: [
        {
          role: 'user',
          content: [document, { type: 'text', text: resumeScanInstruction({ today: input.today, ...input.masters }) }],
        },
      ],
    });

  try {
    let response = await ask();
    // The answer never matched the form's schema: discarded, and asked once more.
    if (response.stop_reason === 'schema_enforcement_failed') response = await ask();

    if (response.stop_reason === 'refusal') {
      throw new ResumeScanError('Claude could not read this resume. Fill the form by hand.');
    }
    if (response.stop_reason !== 'end_turn') {
      throw new ResumeScanError('The resume could not be read completely. Try again, or fill the form by hand.', 502);
    }
    const text = response.content.filter(block => block.type === 'text').at(-1);
    if (!text || text.type !== 'text') throw new ResumeScanError('Claude returned nothing for this resume. Try again.', 502);
    try {
      return sanitizeResumeScan(JSON.parse(text.text));
    } catch {
      throw new ResumeScanError('Claude returned an unreadable answer. Try again.', 502);
    }
  } catch (error) {
    if (error instanceof ResumeScanError) throw error;
    if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
      console.error('[hr resume scan] the Claude API key was refused', error.status);
      throw new ResumeScanError('Resume scanning is not available: the Claude API key was refused. Ask the administrator to check it.', 503);
    }
    if (error instanceof Anthropic.RateLimitError) {
      throw new ResumeScanError('Resume scanning is busy. Try again in a minute.', 429);
    }
    if (error instanceof Anthropic.APIConnectionError) {
      throw new ResumeScanError('Could not reach Claude. Check the connection and try again.', 502);
    }
    if (error instanceof Anthropic.APIError) {
      console.error('[hr resume scan] Claude API error', error.status, error.message);
      throw new ResumeScanError('The resume could not be scanned just now. Try again, or fill the form by hand.', 502);
    }
    throw error;
  }
}
