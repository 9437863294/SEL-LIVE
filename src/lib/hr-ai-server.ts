import 'server-only';

import Anthropic from '@anthropic-ai/sdk';
import JSZip from 'jszip';
import { getFirebaseAdminBucket } from '@/lib/firebase-admin';
import {
  HR_RESUME_ID_PATTERN,
  HR_RESUME_MAX_BYTES,
  HR_RESUME_STORAGE_PREFIX,
  HR_RESUME_TYPES,
  type HrResumeContentType,
} from '@/lib/hr-resume';
import { wordXmlToText } from '@/lib/hr-resume-scan';

/**
 * Claude for the recruitment features (src/lib/hr-recruitment-automation.ts): job description
 * drafting, resume analysis and screening-question drafting. Resume scanning keeps its own call in
 * hr-resume-scan-server.ts.
 *
 * The key is the server's ANTHROPIC_API_KEY (.env.local here, an App Hosting secret in production);
 * it never reaches the browser, and nothing here logs it.
 */

/** The model every recruitment feature uses. */
export const HR_AI_MODEL = 'claude-opus-5-6';

/** A refusal the screen can show as it is, with the HTTP status the route should answer. */
export class HrAiError extends Error {
  readonly status: number;

  constructor(message: string, status = 422) {
    super(message);
    this.status = status;
  }
}

/** Whether this server can call Claude at all: the key is set. */
export const hrAiConfigured = () => Boolean(process.env.ANTHROPIC_API_KEY?.trim());

let client: Anthropic | null = null;
const anthropic = () => (client ??= new Anthropic({ timeout: 180_000, maxRetries: 1 }));

export type HrAiContentBlock = Anthropic.Beta.BetaContentBlockParam;

/** A resume as Claude reads it: a PDF as a document, a Word (.docx) file as its text. */
export async function resumeDocumentBlock(bytes: Uint8Array, contentType: string): Promise<HrAiContentBlock> {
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
    if (!text) throw new HrAiError('This Word resume has no readable text. Upload it as a PDF.');
    return { type: 'document', source: { type: 'text', media_type: 'text/plain', data: text } };
  }
  throw new HrAiError('Old Word (.doc) resumes cannot be read. Upload the resume as a PDF or .docx.');
}

/**
 * A resume uploaded through `POST /api/hr/resumes`, read from Storage. Only the organisation's own
 * uploads: the path carries the organisation.
 */
export async function loadStoredResume(
  organizationId: string,
  resumeFileId: string,
): Promise<{ bytes: Uint8Array; contentType: HrResumeContentType }> {
  if (!HR_RESUME_ID_PATTERN.test(resumeFileId)) throw new HrAiError('This candidate has no uploaded resume.', 404);
  const file = getFirebaseAdminBucket().file(`${HR_RESUME_STORAGE_PREFIX}/${organizationId}/${resumeFileId}`);
  let metadata: { contentType?: string };
  let bytes: Buffer;
  try {
    [[metadata], [bytes]] = await Promise.all([file.getMetadata(), file.download()]);
  } catch (error) {
    if ((error as { code?: number }).code === 404) throw new HrAiError('The resume file was not found. Upload it again.', 404);
    throw error;
  }
  if (!metadata.contentType || !(metadata.contentType in HR_RESUME_TYPES)) {
    throw new HrAiError('Only PDF and Word resumes can be read.', 422);
  }
  if (bytes.byteLength > HR_RESUME_MAX_BYTES) throw new HrAiError('The resume is too large to read.', 422);
  return { bytes: new Uint8Array(bytes), contentType: metadata.contentType as HrResumeContentType };
}

/**
 * Asks Claude for an answer in `schema` (structured output) and returns it through `sanitize`.
 *
 * A declined request is re-run on the fallback model the API picks, inside the same call; an answer
 * that broke the schema is asked for once more. Every failure becomes an `HrAiError` worded for the
 * screen; `failure` is the sentence for a failure the user can only retry ("The job description could
 * not be drafted.").
 */
export async function askClaudeJson<T>(input: {
  /** For the server log only: "jd draft", "resume analysis". */
  label: string;
  system: string;
  content: HrAiContentBlock[];
  schema: Record<string, unknown>;
  sanitize: (raw: unknown) => T;
  failure: string;
  effort?: 'low' | 'medium' | 'high';
  maxTokens?: number;
}): Promise<T> {
  if (!hrAiConfigured()) {
    throw new HrAiError('AI is not set up on this server yet (the Claude API key is missing).', 503);
  }

  const ask = () =>
    anthropic().beta.messages.create({
      model: HR_AI_MODEL,
      max_tokens: input.maxTokens ?? 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: input.effort ?? 'medium', format: { type: 'json_schema', schema: input.schema } },
      system: input.system,
      messages: [{ role: 'user', content: input.content }],
    });

  try {
    let response = await ask();
    if (response.stop_reason === 'schema_enforcement_failed') response = await ask();

    if (response.stop_reason === 'refusal') throw new HrAiError(`${input.failure} Claude declined this request.`);
    if (response.stop_reason !== 'end_turn') throw new HrAiError(`${input.failure} The answer was cut short; try again.`, 502);
    const text = response.content.filter(block => block.type === 'text').at(-1);
    if (!text || text.type !== 'text') throw new HrAiError(`${input.failure} Claude returned nothing; try again.`, 502);
    try {
      return input.sanitize(JSON.parse(text.text));
    } catch {
      throw new HrAiError(`${input.failure} Claude returned an unreadable answer; try again.`, 502);
    }
  } catch (error) {
    if (error instanceof HrAiError) throw error;
    if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
      console.error(`[hr ai ${input.label}] the Claude API key was refused`, error.status);
      throw new HrAiError('AI is not available: the Claude API key was refused. Ask the administrator to check it.', 503);
    }
    if (error instanceof Anthropic.RateLimitError) throw new HrAiError('AI is busy. Try again in a minute.', 429);
    if (error instanceof Anthropic.APIConnectionError) throw new HrAiError('Could not reach Claude. Check the connection and try again.', 502);
    if (error instanceof Anthropic.APIError) {
      console.error(`[hr ai ${input.label}] Claude API error`, error.status, error.message);
      throw new HrAiError(`${input.failure} Try again in a moment.`, 502);
    }
    throw error;
  }
}

/** Today in India, YYYY-MM-DD: what "today" means to every prompt. */
export const indiaToday = (now: Date = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(now);
