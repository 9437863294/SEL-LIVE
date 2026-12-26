/**
 * The App Assistant's rules, free of the server and the browser so they can be tested: its settings,
 * the shape of an answer, and the check every answer passes before it is shown. What Claude is told is
 * in assistant-prompt.ts, which the browser does not need.
 *
 * It answers two kinds of question: where something is in the app (from the page guide), and what the
 * records say (through the read-only lookups of `src/lib/app-data`). Both are cut to what the person
 * asking may open before Claude is involved.
 */

import { VIEWS_MAX, viewNote, type AnswerView } from '../app-data/views.ts';
import { guideLink, type GuideLink } from './access.ts';
import type { GuideModule } from './catalogue.ts';

/** Settings › App Assistant. */
export const APP_ASSISTANT_RESOURCE = 'Settings.App Assistant';

export const QUESTION_MAX = 500;
export const NOTES_MAX = 4000;
export const DAILY_LIMIT_MAX = 500;
/** Earlier questions and answers sent with a new one, so "and for last month?" makes sense. */
export const HISTORY_TURNS = 8;
const HISTORY_TEXT_MAX = 4000;
export const ANSWER_PAGES_MAX = 6;

/** Who has the assistant: nobody, those with a right on its settings (to try it first), or everyone. */
export const ASSISTANT_AUDIENCES = ['off', 'managers', 'everyone'] as const;
export type AssistantAudience = (typeof ASSISTANT_AUDIENCES)[number];

export interface AppAssistantSettings {
  /** Off until somebody turns it on: its button is then hidden and the server refuses questions. */
  availableTo: AssistantAudience;
  /** AI answers. Off: the panel still finds pages by their words, which costs nothing. */
  aiAnswers: boolean;
  /** Questions one person may ask in a day. */
  dailyLimit: number;
  /** Answers may use the company's records. Off: it only says where things are. */
  readRecords: boolean;
  /** Permission modules whose records are never read, whoever asks. */
  closedModules: string[];
  /** For a page the person cannot open: name it and the permission it needs, or leave it out. */
  nameLockedPages: boolean;
  /** The company's own notes: who to ask, which module is used for what. */
  notes: string;
}

export const DEFAULT_APP_ASSISTANT_SETTINGS: AppAssistantSettings = {
  availableTo: 'off',
  aiAnswers: true,
  dailyLimit: 30,
  readRecords: true,
  closedModules: [],
  nameLockedPages: false,
  notes: '',
};

export function sanitizeAppAssistantSettings(input: unknown): AppAssistantSettings {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const fallback = DEFAULT_APP_ASSISTANT_SETTINGS;
  const limit = Math.round(Number(raw.dailyLimit));
  return {
    availableTo: ASSISTANT_AUDIENCES.find((audience) => audience === raw.availableTo) ?? fallback.availableTo,
    aiAnswers: typeof raw.aiAnswers === 'boolean' ? raw.aiAnswers : fallback.aiAnswers,
    dailyLimit: Number.isFinite(limit) && limit >= 1 ? Math.min(limit, DAILY_LIMIT_MAX) : fallback.dailyLimit,
    readRecords: typeof raw.readRecords === 'boolean' ? raw.readRecords : fallback.readRecords,
    closedModules: Array.isArray(raw.closedModules) ? [...new Set(raw.closedModules.filter((name): name is string => typeof name === 'string' && name.length <= 60))].sort().slice(0, 60) : [],
    nameLockedPages: typeof raw.nameLockedPages === 'boolean' ? raw.nameLockedPages : fallback.nameLockedPages,
    notes: typeof raw.notes === 'string' ? raw.notes.trim().slice(0, NOTES_MAX) : fallback.notes,
  };
}

export interface AssistantTurn {
  role: 'user' | 'assistant';
  content: string;
}

/** The conversation so far as the browser sent it: known roles, trimmed, starting with a question. */
export function sanitizeHistory(input: unknown): AssistantTurn[] {
  if (!Array.isArray(input)) return [];
  const turns = input
    .filter((turn): turn is AssistantTurn => Boolean(turn) && (turn.role === 'user' || turn.role === 'assistant') && typeof turn.content === 'string' && turn.content.trim() !== '')
    .map((turn) => ({ role: turn.role, content: turn.content.trim().slice(0, HISTORY_TEXT_MAX) }))
    .slice(-HISTORY_TURNS);
  while (turns.length && turns[0]!.role !== 'user') turns.shift();
  return turns;
}

/** A page address as the browser sent it: a path inside the app, or nothing. */
export const sanitizePage = (value: unknown): string | null =>
  typeof value === 'string' && /^\/[\w\-./%?=&~+:@,]*$/.test(value) && value.length <= 300 ? value : null;

export const ASSISTANT_OUTCOMES = ['answered', 'not_found', 'no_access', 'off_topic'] as const;
export type AssistantOutcome = (typeof ASSISTANT_OUTCOMES)[number];

export const ASSISTANT_SCHEMA = {
  type: 'object',
  properties: {
    answer: { type: 'string', description: 'The reply shown to the person.' },
    pages: { type: 'array', items: { type: 'string' }, description: 'What to open next, best first: page ids from the list, and refs of records from the lookups.' },
    show: {
      type: 'array',
      description: 'The lookups the app draws under the answer, most important first. Empty when no lookup was used.',
      items: {
        type: 'object',
        properties: {
          result: { type: 'string', description: 'The result id a lookup gave, such as "r1".' },
          title: { type: 'string', description: 'A short title for the table or chart, in the language of the answer.' },
          as: { type: 'string', enum: ['table', 'chart'], description: 'What to open on. The person can switch.' },
        },
        required: ['result', 'title', 'as'],
        additionalProperties: false,
      },
    },
    outcome: { type: 'string', enum: [...ASSISTANT_OUTCOMES] },
  },
  required: ['answer', 'show', 'pages', 'outcome'],
  additionalProperties: false,
} as const;

export interface AssistantAnswer {
  answer: string;
  /** Tables, charts and records drawn from the lookups. */
  views: AnswerView[];
  pages: GuideLink[];
  outcome: AssistantOutcome;
}

/** Where an answer's links to records and its tables come from: the lookups of this one question. */
export interface AnswerSource {
  links: ReadonlyMap<string, GuideLink>;
  view(id: string, title: string, first: 'table' | 'chart'): AnswerView | null;
  onlyResult(): string | null;
}

/** An answer as the next question carries it: its words, and in short what its tables said. */
export const answerNote = (answer: AssistantAnswer): string => [answer.answer, ...answer.views.map(viewNote)].join('\n').slice(0, HISTORY_TEXT_MAX);

/**
 * An answer as the screen may show it. A link is kept only when it is one of the person's own pages or
 * a record a lookup handed over for this question, so a made-up or forbidden link never reaches them
 * whatever the model wrote.
 */
export function sanitizeAssistantAnswer(raw: unknown, open: readonly GuideModule[], found?: AnswerSource): AssistantAnswer {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const answer = typeof value.answer === 'string' ? value.answer.trim() : '';
  if (!answer) throw new Error('The answer is empty.');
  const links = new Map(open.flatMap((module) => module.pages.map((page) => [page.id, guideLink(module, page)] as const)));
  const ids = Array.isArray(value.pages) ? value.pages.filter((id): id is string => typeof id === 'string') : [];
  const pages = [...new Set(ids.map((id) => id.trim()))].flatMap((id) => links.get(id) ?? found?.links.get(id) ?? []).slice(0, ANSWER_PAGES_MAX);
  const outcome = ASSISTANT_OUTCOMES.find((name) => name === value.outcome) ?? 'answered';

  const asked = Array.isArray(value.show) ? value.show : [];
  const views = found ? [...new Map(asked.flatMap((raw): [string, AnswerView][] => {
    const item = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const id = String(item.result ?? '');
    const view = found.view(id, typeof item.title === 'string' ? item.title.slice(0, 120) : '', item.as === 'chart' ? 'chart' : 'table');
    return view ? [[id, view]] : [];
  })).values()].slice(0, VIEWS_MAX) : [];
  // An answer from one lookup is shown with it even when Claude forgot to ask.
  const only = found && !views.length && outcome === 'answered' ? found.onlyResult() : null;
  const drawn = only ? found!.view(only, '', 'table') : null;
  return { answer, views: drawn ? [drawn] : views, pages, outcome };
}

/** Questions to start from, for the modules this person can open; about records first when it may read them. */
export function starterQuestions(open: readonly GuideModule[], records = false): string[] {
  const has = (id: string) => open.some((module) => module.pages.some((page) => page.id === id));
  const ideas: [string, string][] = [
    ...(records
      ? ([
          ['/insurance/premium-due', 'Which insurance is due this month?'],
          ['/recurring-payments/upcoming', 'Which payments are due in the next 7 days?'],
          ['/vehicle-management/renewals', 'Which vehicle papers expire soon?'],
          ['/expenses/my-requests', 'What is the status of my expense requests?'],
        ] as [string, string][])
      : []),
    ['/bank-balance/reports/account-statement', 'Where can I see a bank account statement?'],
    ['/daily-requisition/reports/ageing', 'Which report shows requisitions pending the longest?'],
    ['/bill-tracking/reports/not-received', 'Which report shows client bills not received?'],
    ['/project-management/erection/tower-progress/reports', 'Where is the tower progress report?'],
    ['/hr/requirements/new', 'How do I ask for a new person in my team?'],
    ['/vehicle-management/renewals', 'Where do I see vehicle papers due for renewal?'],
    ['/e-approval/create', 'How do I raise a note-sheet for approval?'],
    ['/tour-travel/my-travel', 'How do I claim my travel expenses?'],
    ['/driver-management/my-trips', 'How do I record a trip in my own vehicle?'],
    ['/my-work', 'Where do I see everything waiting for me?'],
    ['/settings/appearance', 'How do I change the theme or text size?'],
  ];
  return ideas.filter(([id]) => has(id)).map(([, question]) => question).slice(0, 4);
}
