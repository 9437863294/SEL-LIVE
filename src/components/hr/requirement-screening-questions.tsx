'use client';

import { useState } from 'react';
import { ArrowDown, ArrowUp, Check, Loader2, Plus, RotateCcw, Save, Sparkles, Trash2, Undo2, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { InfoTip } from '@/components/shared/info-tip';
import { useToast } from '@/hooks/use-toast';
import { hrApi, useHrAiStatus } from '@/lib/hr-api-client';
import { ctcPeriodWords } from '@/lib/hr-ctc';
import { useHrCtcBasis } from '@/lib/hr-ctc-basis-store';
import {
  SCREENING_PROFILE_FIELDS,
  SCREENING_QUESTION_TYPES,
  SCREENING_QUESTION_TYPE_LABELS,
  type ScreeningProfileField,
  type ScreeningQuestion,
  type ScreeningQuestionType,
} from '@/lib/hr-recruitment-automation';
import type { HrRequirement, HrSettings } from '@/lib/hr-requirement';
import {
  SCREENING_PROFILE_FIELD_LABELS,
  cleanScreeningQuestions,
  newScreeningQuestionId,
  screeningMappingFits,
  screeningQuestionsFor,
  type ScreeningQuestionSuggestion,
} from '@/lib/hr-screening';
import { cn } from '@/lib/utils';
import { HR_DIALOG_PRIMARY, HrDialogSection, HrThemedDialog } from './hr-dialog-kit';
import { HrTagInput } from './hr-multi-picker';
import { HrAlertNotice, HrSection } from './hr-ui';
import { useHrPermissions } from './use-hr-config';

/**
 * Screening questions (src/lib/hr-screening.ts): the editor shared by Requirement › Screening
 * questions and HR Settings › Screening, and the requirement's tab — which set its candidates are
 * asked (its own, or HR Settings' default), Draft with AI, Save, Reset to default.
 *
 * Writes go through /api/hr/screening/questions (the requirement's fields are server-written).
 * A link already sent keeps the questions it was made with.
 */

const NO_FIELD = 'none';

const ORIGIN_LABELS: Record<NonNullable<ScreeningQuestion['origin']>, string> = { default: 'Standard', hr: 'HR', ai: 'AI' };

/** The first thing wrong with a list, worded for HR; null when it can be saved. */
export function screeningQuestionProblem(questions: readonly ScreeningQuestion[]): string | null {
  if (!questions.length) return 'Add at least one question.';
  for (const [index, question] of questions.entries()) {
    if (!question.text.trim()) return `Question ${index + 1} has no text.`;
    if (question.type === 'choice' && (question.options ?? []).map(option => option.trim()).filter(Boolean).length < 2) {
      return `Question ${index + 1} needs at least two options.`;
    }
  }
  if (questions.length > 40) return 'At most 40 questions.';
  return null;
}

/**
 * The question list editor: text, type, required, options, the profile field an answer fills, a
 * hint for the candidate; reorder and remove. Controlled: `value` in, `onChange` out.
 */
export function ScreeningQuestionEditor({
  value,
  onChange,
  disabled = false,
}: {
  value: ScreeningQuestion[];
  onChange: (value: ScreeningQuestion[]) => void;
  disabled?: boolean;
}) {
  const basis = useHrCtcBasis();
  const update = (index: number, patch: Partial<ScreeningQuestion>) =>
    onChange(value.map((question, position) => (position === index ? { ...question, ...patch } : question)));
  const move = (index: number, by: -1 | 1) => {
    const target = index + by;
    if (target < 0 || target >= value.length) return;
    const next = [...value];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  };
  const remove = (index: number) => onChange(value.filter((_, position) => position !== index));
  const add = () =>
    onChange([...value, { id: newScreeningQuestionId(value), text: '', type: 'text', required: false, mapsTo: null, origin: 'hr' }]);
  const setType = (index: number, type: ScreeningQuestionType) => {
    const question = value[index];
    update(index, {
      type,
      mapsTo: screeningMappingFits(question.mapsTo, type) ? question.mapsTo ?? null : null,
      options: type === 'choice' ? (question.options?.length ? question.options : []) : undefined,
    });
  };
  const usedFields = new Map<ScreeningProfileField, number>();
  value.forEach((question, index) => {
    if (question.mapsTo && !usedFields.has(question.mapsTo)) usedFields.set(question.mapsTo, index);
  });

  return (
    <div className="space-y-2.5">
      {value.map((question, index) => {
        const fittingFields = SCREENING_PROFILE_FIELDS.filter(field => screeningMappingFits(field, question.type));
        const textMissing = !question.text.trim();
        return (
          <div key={question.id} className={cn('rounded-xl border bg-white p-3', textMissing ? 'border-amber-200' : 'border-slate-200')}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-indigo-50 text-[11px] font-semibold text-indigo-700">{index + 1}</span>
              {question.origin && question.origin !== 'hr' && (
                <Badge variant="neutral" className="text-[10px]">
                  {ORIGIN_LABELS[question.origin]}
                </Badge>
              )}
              <label className="ml-auto flex items-center gap-1.5 text-xs text-slate-700">
                <Switch checked={question.required} disabled={disabled} onCheckedChange={required => update(index, { required })} aria-label="Required" />
                Required
              </label>
              <div className="flex items-center gap-0.5">
                <Button type="button" variant="ghost" size="icon" className="h-8 w-8" disabled={disabled || index === 0} onClick={() => move(index, -1)} aria-label="Move up">
                  <ArrowUp className="h-3.5 w-3.5" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8"
                  disabled={disabled || index === value.length - 1}
                  onClick={() => move(index, 1)}
                  aria-label="Move down"
                >
                  <ArrowDown className="h-3.5 w-3.5" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 text-rose-600 hover:text-rose-700"
                  disabled={disabled}
                  onClick={() => remove(index)}
                  aria-label={`Remove question ${index + 1}`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>

            <div className="mt-2 min-w-0">
              <Label htmlFor={`sq-text-${question.id}`} className="sr-only">
                Question {index + 1}
              </Label>
              <Input
                id={`sq-text-${question.id}`}
                value={question.text}
                maxLength={300}
                disabled={disabled}
                placeholder="The question, as the candidate reads it"
                onChange={event => update(index, { text: event.target.value })}
              />
            </div>

            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
              <div className="min-w-0">
                <Label className="text-[11px] text-slate-600">Answer type</Label>
                <Select value={question.type} disabled={disabled} onValueChange={type => setType(index, type as ScreeningQuestionType)}>
                  <SelectTrigger className="mt-0.5 h-9 text-left [&>span]:truncate">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SCREENING_QUESTION_TYPES.map(type => (
                      <SelectItem key={type} value={type}>
                        {SCREENING_QUESTION_TYPE_LABELS[type]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1">
                  <Label className="text-[11px] text-slate-600">Fills</Label>
                  <InfoTip label="About Fills">
                    The candidate profile or screening field the answer is copied to. CTC, notice period, experience and location can update the
                    candidate’s profile (HR Settings › Screening says when); the rest prefill HR’s Screen form.
                  </InfoTip>
                </div>
                <Select
                  value={question.mapsTo ?? NO_FIELD}
                  disabled={disabled || fittingFields.length === 0}
                  onValueChange={field => update(index, { mapsTo: field === NO_FIELD ? null : (field as ScreeningProfileField) })}
                >
                  <SelectTrigger className="mt-0.5 h-9 text-left [&>span]:truncate">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_FIELD}>Nothing</SelectItem>
                    {fittingFields.map(field => {
                      const owner = usedFields.get(field);
                      return (
                        <SelectItem key={field} value={field} disabled={owner !== undefined && owner !== index}>
                          {SCREENING_PROFILE_FIELD_LABELS[field]}
                          {owner !== undefined && owner !== index ? ` (question ${owner + 1})` : ''}
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
              </div>
              <div className="min-w-0">
                <Label htmlFor={`sq-help-${question.id}`} className="text-[11px] text-slate-600">
                  Hint for the candidate
                </Label>
                <Input
                  id={`sq-help-${question.id}`}
                  className="mt-0.5 h-9"
                  value={question.help ?? ''}
                  maxLength={300}
                  disabled={disabled}
                  placeholder="Optional"
                  onChange={event => update(index, { help: event.target.value || undefined })}
                />
              </div>
            </div>

            {question.type === 'choice' && (
              <div className="mt-2 min-w-0">
                <Label className="text-[11px] text-slate-600">Options (2 to 12)</Label>
                <HrTagInput
                  className="mt-0.5"
                  value={(question.options ?? []).filter(Boolean)}
                  disabled={disabled}
                  placeholder="Type an option and press Enter…"
                  validate={entry => {
                    const option = entry.replace(/\s+/g, ' ').trim().slice(0, 120);
                    return option && (question.options ?? []).length < 12 ? option : null;
                  }}
                  onChange={options => update(index, { options })}
                />
              </div>
            )}
            {question.type === 'amount' && (
              <p className="mt-1.5 text-[11px] text-slate-500">
                Candidates type it in rupees {ctcPeriodWords(basis)} (HR Settings › Compensation › CTC basis); it is kept as the annual figure.
              </p>
            )}
          </div>
        );
      })}

      <Button type="button" variant="outline" size="sm" className="gap-1.5" disabled={disabled || value.length >= 40} onClick={add}>
        <Plus className="h-3.5 w-3.5" /> Add question
      </Button>
    </div>
  );
}

/** Requirement › Screening questions. */
export function RequirementScreeningQuestions({ requirement, settings }: { requirement: HrRequirement; settings: HrSettings }) {
  const { toast } = useToast();
  const permissions = useHrPermissions();
  const ai = useHrAiStatus();
  const screening = settings.screening;
  const canEdit = (permissions.can('Manage Sourcing', 'Requirements') || permissions.can('Edit', 'Requirements')) && screening.enabled;
  const effective = screeningQuestionsFor(requirement, screening);
  const [draft, setDraft] = useState<ScreeningQuestion[] | null>(null);
  const [busy, setBusy] = useState<'save' | 'reset' | 'ai' | null>(null);
  const [suggestions, setSuggestions] = useState<ScreeningQuestionSuggestion[] | null>(null);
  const [resetOpen, setResetOpen] = useState(false);
  const questions = draft ?? effective.questions;
  const problem = draft ? screeningQuestionProblem(draft) : null;
  const own = effective.source === 'requirement';

  const save = async () => {
    if (!draft) return;
    if (problem) {
      toast({ title: 'Check the questions', description: problem, variant: 'destructive' });
      return;
    }
    setBusy('save');
    try {
      await hrApi('/api/hr/screening/questions', {
        body: { requirementId: requirement.id, questions: cleanScreeningQuestions(draft) },
        fallback: 'The screening questions could not be saved.',
      });
      setDraft(null);
      toast({ title: 'Screening questions saved', description: 'New screening links for this requirement ask these questions.' });
    } catch (error) {
      toast({ title: 'Not saved', description: error instanceof Error ? error.message : 'Something went wrong.', variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };

  const reset = async () => {
    setBusy('reset');
    try {
      await hrApi('/api/hr/screening/questions', {
        body: { requirementId: requirement.id, questions: null },
        fallback: 'The screening questions could not be reset.',
      });
      setDraft(null);
      setResetOpen(false);
      toast({ title: 'Back to the default questions', description: 'New links use HR Settings’ screening questions.' });
    } catch (error) {
      toast({ title: 'Not reset', description: error instanceof Error ? error.message : 'Something went wrong.', variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };

  const draftWithAi = async () => {
    setBusy('ai');
    try {
      const reply = await hrApi<{ suggestions: ScreeningQuestionSuggestion[]; jobDescriptionUsed?: boolean }>('/api/hr/ai/screening-questions', {
        body: { requirementId: requirement.id },
        fallback: 'The screening questions could not be drafted.',
      });
      setSuggestions(reply.suggestions);
      toast({
        title: `${reply.suggestions.length} question${reply.suggestions.length === 1 ? '' : 's'} suggested`,
        description: `${reply.jobDescriptionUsed ? 'From the requirement and its job description.' : 'From the requirement (no job description yet).'} Keep or drop each one.`,
      });
    } catch (error) {
      toast({ title: 'No suggestions', description: error instanceof Error ? error.message : 'Something went wrong.', variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };

  const keep = (picked: ScreeningQuestionSuggestion[]) => {
    setDraft(current => {
      const next = [...(current ?? effective.questions)];
      for (const suggestion of picked) next.push({ ...suggestion.question, id: newScreeningQuestionId(next, 'ai'), origin: 'ai' });
      return next;
    });
    setSuggestions(current => {
      const left = (current ?? []).filter(entry => !picked.includes(entry));
      return left.length ? left : null;
    });
  };
  const drop = (suggestion: ScreeningQuestionSuggestion) =>
    setSuggestions(current => {
      const left = (current ?? []).filter(entry => entry !== suggestion);
      return left.length ? left : null;
    });

  return (
    <div className="space-y-3">
      {!screening.enabled && (
        <HrAlertNotice tone="amber" title="Switched off">
          Screening without calling is off in HR Settings › AI & automation. The questions below are kept but no links are sent.
        </HrAlertNotice>
      )}

      <HrSection
        title="Screening questions"
        tip="What a candidate for this requirement answers on the screening form, before anyone calls them. Links already sent keep the questions they were made with."
      >
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Badge variant={own ? 'default' : 'neutral'}>{own ? 'This requirement’s own questions' : 'Default questions'}</Badge>
          <span className="text-xs text-slate-600">
            {own
              ? requirement.screeningQuestionsUpdatedByName
                ? `Saved by ${requirement.screeningQuestionsUpdatedByName}${
                    requirement.screeningQuestionsUpdatedAt
                      ? ` on ${new Date(requirement.screeningQuestionsUpdatedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}`
                      : ''
                  }`
                : ''
              : 'From HR Settings › AI & automation › Screening. Change them here to give this requirement its own.'}
          </span>
          {draft && <span className="text-xs font-medium text-amber-700">Unsaved changes</span>}
        </div>

        {canEdit && (
          <div className="mb-3 flex flex-wrap gap-2">
            {ai?.screeningQuestionDrafting && (
              <Button type="button" variant="outline" size="sm" className="gap-1.5" disabled={busy !== null} onClick={() => void draftWithAi()}>
                {busy === 'ai' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5 text-violet-600" />}
                {busy === 'ai' ? 'Drafting…' : 'Draft with AI'}
              </Button>
            )}
            {draft && (
              <Button type="button" variant="outline" size="sm" className="gap-1.5" disabled={busy !== null} onClick={() => setDraft(null)}>
                <Undo2 className="h-3.5 w-3.5" /> Discard changes
              </Button>
            )}
            {own && !draft && (
              <Button type="button" variant="outline" size="sm" className="gap-1.5" disabled={busy !== null} onClick={() => setResetOpen(true)}>
                <RotateCcw className="h-3.5 w-3.5" /> Reset to default
              </Button>
            )}
            <Button type="button" size="sm" className="gap-1.5" disabled={!draft || busy !== null} onClick={() => void save()}>
              {busy === 'save' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Save
            </Button>
          </div>
        )}

        {problem && <p className="mb-2 text-xs font-medium text-amber-700">{problem}</p>}

        {suggestions && suggestions.length > 0 && (
          <div className="mb-3 rounded-xl border border-violet-200 bg-violet-50/60 p-3">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <Sparkles className="h-4 w-4 text-violet-600" />
              <span className="text-sm font-semibold text-violet-900">Suggested by AI</span>
              <InfoTip label="About the suggestions">
                Claude drafted these from the requirement and its job description. Nothing is added until you keep it, and nothing is saved until you
                press Save. Check each question is fair and relevant to the role.
              </InfoTip>
              <div className="ml-auto flex gap-1.5">
                <Button type="button" size="sm" variant="outline" className="h-8 gap-1" onClick={() => keep(suggestions)}>
                  <Check className="h-3.5 w-3.5" /> Keep all
                </Button>
                <Button type="button" size="sm" variant="ghost" className="h-8 gap-1" onClick={() => setSuggestions(null)}>
                  <X className="h-3.5 w-3.5" /> Drop all
                </Button>
              </div>
            </div>
            <ul className="space-y-2">
              {suggestions.map(suggestion => (
                <li key={suggestion.question.id} className="flex flex-col gap-2 rounded-lg border border-violet-100 bg-white p-2.5 sm:flex-row sm:items-center">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start gap-1.5">
                      <span className="min-w-0 break-words text-sm font-medium text-slate-800">{suggestion.question.text}</span>
                      {suggestion.reason && <InfoTip label="Why this question">{suggestion.reason}</InfoTip>}
                    </div>
                    <div className="mt-0.5 flex flex-wrap gap-1.5 text-[11px] text-slate-500">
                      <span>{SCREENING_QUESTION_TYPE_LABELS[suggestion.question.type]}</span>
                      <span>·</span>
                      <span>{suggestion.question.required ? 'Required' : 'Optional'}</span>
                      {suggestion.question.options?.length ? (
                        <>
                          <span>·</span>
                          <span className="min-w-0 break-words">{suggestion.question.options.join(' / ')}</span>
                        </>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex shrink-0 gap-1.5">
                    <Button type="button" size="sm" className="h-8 gap-1" onClick={() => keep([suggestion])}>
                      <Check className="h-3.5 w-3.5" /> Keep
                    </Button>
                    <Button type="button" size="sm" variant="outline" className="h-8 gap-1" onClick={() => drop(suggestion)}>
                      <X className="h-3.5 w-3.5" /> Drop
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        <ScreeningQuestionEditor value={questions} onChange={setDraft} disabled={!canEdit || busy !== null} />
      </HrSection>

      {resetOpen && (
        <HrThemedDialog
          open
          onOpenChange={open => !open && busy !== 'reset' && setResetOpen(false)}
          eyebrow="PEOPLE & CULTURE · SCREENING"
          title="Reset to the default questions?"
          subtitle={`${requirement.requirementNumber} · ${requirement.designation}`}
          size="sm"
          preventClose={busy === 'reset'}
          actions={
            <>
              <Button type="button" variant="outline" disabled={busy === 'reset'} onClick={() => setResetOpen(false)}>
                Cancel
              </Button>
              <Button type="button" className={cn('gap-1.5', HR_DIALOG_PRIMARY)} disabled={busy === 'reset'} onClick={() => void reset()}>
                {busy === 'reset' ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />} Reset
              </Button>
            </>
          }
        >
          <HrDialogSection tone="amber" icon={RotateCcw} title="This requirement’s own questions go" columns={1}>
            <p className="text-sm text-[#59536e]">
              New screening links will ask HR Settings’ default questions. Links already sent keep their questions, and answers already received stay.
            </p>
          </HrDialogSection>
        </HrThemedDialog>
      )}
    </div>
  );
}
