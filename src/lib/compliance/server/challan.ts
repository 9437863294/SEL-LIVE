import 'server-only';

/** Reads an attached challan for the remittance form. Nothing is saved; a person confirms it. */

import { askClaudeJson, hrAiConfigured, HrAiError, type HrAiContentBlock } from '@/lib/hr-ai-server';
import { CHALLAN_SCHEMA, CHALLAN_SYSTEM, sanitizeChallan } from '../challan';
import { monthLabel } from '../dates';
import { packId, type ComplianceOrder } from '../types';
import { ComplianceError, type ComplianceContext } from './context';
import { fileBytes } from './files';
import { settingsFor } from './setup';

const READABLE = new Set(['application/pdf', 'image/jpeg', 'image/png']);

export async function readChallan(context: ComplianceContext, order: ComplianceOrder, month: string, itemKey: string, fileId: string) {
  const item = order.profile.find((entry) => entry.key === itemKey && entry.enabled);
  // Only what the checklist calls a challan is ever sent: an ECR or wage slip lists every person's numbers.
  if (!item?.challan) throw new ComplianceError('Only a PF or ESIC challan can be read.');
  if (!(await settingsFor(context)).challanReading) throw new ComplianceError('Reading challans is switched off in Settings.', 403);
  if (!hrAiConfigured()) throw new ComplianceError('AI is not set up on this server yet, so type the challan details in.', 503);
  const { file, bytes } = await fileBytes(context, fileId);
  if (file.packId !== packId(order.id, month) || file.itemKey !== itemKey) throw new ComplianceError('That file was not found.', 404);
  if (!READABLE.has(file.contentType)) throw new ComplianceError('Only a PDF or a photo can be read.', 422);
  const data = bytes.toString('base64');
  const block: HrAiContentBlock = file.contentType === 'application/pdf'
    ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } }
    : { type: 'image', source: { type: 'base64', media_type: file.contentType as 'image/jpeg' | 'image/png', data } };
  try {
    const reading = await askClaudeJson({
      label: 'compliance challan', system: CHALLAN_SYSTEM, content: [block, { type: 'text', text: `This should be the ${item.challan === 'pf' ? 'PF' : 'ESIC'} challan for the wage month ${monthLabel(month)}. Copy its details.` }],
      schema: CHALLAN_SCHEMA, sanitize: sanitizeChallan, failure: 'The challan could not be read.', effort: 'low',
    });
    if (!reading) throw new ComplianceError('This does not look like a PF or ESIC challan. Type the details in.', 422);
    return { head: item.challan, reading };
  } catch (error) {
    if (error instanceof HrAiError) throw new ComplianceError(error.message, 502);
    throw error;
  }
}
