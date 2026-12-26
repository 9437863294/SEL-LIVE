import 'server-only';

import { FieldValue } from 'firebase-admin/firestore';
import type { AccessRequestContext } from '@/lib/access-control-server';
import { DataQuestionError } from '@/lib/app-data/engine';
import { serverReader } from '@/lib/app-data/reader-server';
import { DATA_SOURCES } from '@/lib/app-data/registry';
import { DataDesk, openSources, toolDefinitions } from '@/lib/app-data/tools';
import { dataViewer } from '@/lib/app-data/viewer';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { askClaudeWithTools, hrAiConfigured, HrAiError, indiaToday } from '@/lib/hr-ai-server';
import { guideFor } from './access';
import {
  APP_ASSISTANT_RESOURCE,
  ASSISTANT_SCHEMA,
  sanitizeAppAssistantSettings,
  sanitizeAssistantAnswer,
  type AppAssistantSettings,
  type AssistantAnswer,
  type AssistantTurn,
} from './assistant';
import { assistantQuestion, assistantSystem } from './assistant-prompt';

/**
 * The App Assistant on the server: its settings, each person's questions for the day, and the
 * conversation with Claude. Claude is given the question, the asker's name, the pages and record kinds
 * they may open, and the results of the lookups it asks for: only rows that person may see.
 */

const settingsRef = () => getFirebaseAdminFirestore().collection('settings').doc('appAssistant');
/** One document per person: today's date and how many questions they have asked. */
const usageRef = (userId: string) => getFirebaseAdminFirestore().collection('appAssistantUsage').doc(userId);

/** Whether this server can call Claude at all: it holds an API key. */
export const appAssistantConfigured = () => hrAiConfigured();

export async function readAppAssistantSettings(): Promise<AppAssistantSettings> {
  return sanitizeAppAssistantSettings((await settingsRef().get()).data());
}

export async function saveAppAssistantSettings(settings: AppAssistantSettings, userId: string): Promise<void> {
  await settingsRef().set({ ...settings, updatedBy: userId, updatedAt: FieldValue.serverTimestamp() });
}

type Asker = Pick<AccessRequestContext, 'userId' | 'userName' | 'organizationId' | 'permissions' | 'roleNames' | 'projectIds' | 'departmentIds'>;

/** Whether this person has the assistant at all: Settings › App Assistant › Who can use it. */
export const assistantOpenTo = (asker: Asker, settings: AppAssistantSettings): boolean =>
  settings.availableTo === 'everyone' ||
  (settings.availableTo === 'managers' && ['View', 'Edit'].some((action) => dataViewer(asker).can(action, APP_ASSISTANT_RESOURCE)));

/** The record kinds this person can ask about under the settings in force. */
const sourcesFor = (asker: Asker, settings: AppAssistantSettings) =>
  settings.readRecords ? openSources(DATA_SOURCES, dataViewer(asker), settings.closedModules) : [];

/** Whether somebody has any records to ask about, for the questions the panel suggests. */
export const canAskAboutRecords = (asker: Asker, settings: AppAssistantSettings) => sourcesFor(asker, settings).length > 0;

const askedOn = (data: FirebaseFirestore.DocumentData | undefined, day: string) =>
  data?.day === day && Number.isFinite(data.count) ? Number(data.count) : 0;

export async function questionsLeft(userId: string, limit: number): Promise<number> {
  return Math.max(0, limit - askedOn((await usageRef(userId).get()).data(), indiaToday()));
}

/** Counts one question, or refuses when the day's are used up. Returns how many are left. */
async function takeQuestion(userId: string, limit: number): Promise<number> {
  const day = indiaToday();
  return getFirebaseAdminFirestore().runTransaction(async (transaction) => {
    const asked = askedOn((await transaction.get(usageRef(userId))).data(), day);
    if (asked >= limit) {
      throw new HrAiError(`You have asked today's ${limit} questions. You can still find a page by typing its name.`, 429);
    }
    transaction.set(usageRef(userId), { day, count: asked + 1, updatedAt: FieldValue.serverTimestamp() });
    return limit - asked - 1;
  });
}

/** A question that got no answer is not held against the person. */
async function returnQuestion(userId: string): Promise<void> {
  const day = indiaToday();
  await getFirebaseAdminFirestore().runTransaction(async (transaction) => {
    const asked = askedOn((await transaction.get(usageRef(userId))).data(), day);
    if (asked > 0) transaction.set(usageRef(userId), { day, count: asked - 1, updatedAt: FieldValue.serverTimestamp() });
  });
}

export interface AssistantReply extends AssistantAnswer {
  left: number;
}

/**
 * Checks that a question may be asked and counts it, then returns the function that answers it. In
 * two steps so that a refusal is an ordinary error response, before the answer starts to stream.
 */
export async function openQuestion(input: {
  asker: Asker;
  /** Whose day the question counts against: the signed-in person, also while viewing as another. */
  countFor: string;
  question: string;
  history: AssistantTurn[];
  page: string | null;
}): Promise<(onStep: (text: string) => void) => Promise<{ reply: AssistantReply; recordsRead: string[] }>> {
  const settings = await readAppAssistantSettings();
  if (!assistantOpenTo(input.asker, settings)) throw new HrAiError('The App Assistant is switched off.', 403);
  if (!settings.aiAnswers) throw new HrAiError('AI answers are switched off. You can still find a page by typing its name.', 403);
  if (!appAssistantConfigured()) throw new HrAiError('AI is not set up on this server yet. You can still find a page by typing its name.', 503);

  const { asker } = input;
  const guide = guideFor(asker.permissions);
  const sources = sourcesFor(asker, settings);
  const today = indiaToday();
  const left = await takeQuestion(input.countFor, settings.dailyLimit);

  return async (onStep) => {
    const read = serverReader();
    const desk = new DataDesk({ sources, viewer: dataViewer(asker), read, today, cut: read.cut });
    try {
      const answer = await askClaudeWithTools({
        label: 'app assistant',
        system: assistantSystem(guide, settings, sources),
        history: input.history,
        question: assistantQuestion({ question: input.question, today, personName: asker.userName, page: input.page }),
        tools: toolDefinitions(sources),
        runTool: (name, asked) => desk.run(name, asked),
        correctable: DataQuestionError,
        onTool: (name, asked) => onStep(desk.saying(name, asked)),
        schema: ASSISTANT_SCHEMA,
        sanitize: (raw) => sanitizeAssistantAnswer(raw, guide.open, desk),
        failure: 'Your question could not be answered.',
        effort: sources.length ? 'medium' : 'low',
      });
      return { reply: { ...answer, left }, recordsRead: [...desk.used] };
    } catch (error) {
      await returnQuestion(input.countFor).catch(() => undefined);
      throw error;
    }
  };
}
