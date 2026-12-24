'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, ArrowRight, CheckCircle2, Clock, Link2Off, Loader2, Lock, Mail, Phone, ShieldCheck, TimerOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import type { CompanyProfile } from '@/lib/company-profile';
import { checkScreeningAnswers, type ScreeningPortalQuestion, type ScreeningPortalView } from '@/lib/hr-screening';
import { cn } from '@/lib/utils';

/**
 * The candidate's screening page (`/screening/<token>`, src/lib/hr-screening.ts): a pinned header
 * with the company's logo, a short greeting, the questions one card each, and one Submit with a
 * confirmation — answers go once. Phone first: big tap targets, one column.
 *
 * Public and unauthenticated: everything goes through `/api/hr/screening/portal`, and the token in
 * the address is the only credential. The wording stays neutral — it is about "your application",
 * never a welcome or anything about joining. Always light (`keep-light`).
 */

type LinkState = 'invalid' | 'expired' | 'closed' | 'submitted' | 'error';

const INK = '#193446';
const MUTED = '#647b89';
const TEAL = '#16777b';
const PAGE_BG = '#f4f7f9';
const APP_LOGO = '/logo.png';

type AnswerValue = string;

const prettyDate = (value: string | null | undefined) => {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
};

function initialsOf(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(word => /^[A-Za-z]/.test(word))
      .slice(0, 3)
      .map(word => word[0].toUpperCase())
      .join('') || 'HR'
  );
}

/** Whether a question has an answer typed in (for the progress line). */
const answered = (value: AnswerValue | undefined) => typeof value === 'string' && value.trim() !== '';

export function ScreeningPortalPage({ token }: { token: string }) {
  const [view, setView] = useState<ScreeningPortalView | null>(null);
  const [company, setCompany] = useState<CompanyProfile | null>(null);
  const [failure, setFailure] = useState<{ message: string; state: LinkState } | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/hr/screening/portal?token=${encodeURIComponent(token)}`, { cache: 'no-store' });
      const data = (await response.json().catch(() => ({}))) as {
        view?: ScreeningPortalView;
        company?: CompanyProfile | null;
        error?: string;
        state?: LinkState;
      };
      if (data.company) setCompany(data.company);
      if (!response.ok || !data.view) {
        setFailure({ message: data.error || 'This page could not be loaded.', state: data.state || 'error' });
        setView(null);
      } else {
        setFailure(null);
        setView(data.view);
      }
    } catch {
      setFailure({ message: 'We could not reach the server. Check your connection and reload the page.', state: 'error' });
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    // Loading the page's data on arrival is the point of this effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  return (
    <div className="keep-light min-h-screen text-[15px] leading-normal" style={{ background: PAGE_BG, color: INK }}>
      <PortalHeader company={company} />
      {/* The whole width, as the document portal: the questions sit beside a pinned panel on wide screens. */}
      <main className="w-full px-4 pb-10 sm:px-8">
        {loading ? (
          <div className="mx-auto mt-10 flex max-w-3xl items-center justify-center gap-2 rounded-2xl border border-[#dfe8eb] bg-white px-4 py-14 text-sm text-slate-600">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading your questions…
          </div>
        ) : failure ? (
          <div className="mx-auto mt-6 max-w-3xl sm:mt-10">
            <LinkProblem failure={failure} company={company} onRetry={() => void load()} />
          </div>
        ) : view?.state === 'submitted' ? (
          <div className="mx-auto max-w-3xl">
            <ThankYou firstName={view.firstName} company={company} submittedAt={view.submittedAt} />
          </div>
        ) : view ? (
          <QuestionForm view={view} token={token} company={company} />
        ) : null}
      </main>
    </div>
  );
}

/* ── header ───────────────────────────────────────────────────────────────────────────────────── */

function PortalHeader({ company }: { company: CompanyProfile | null }) {
  const name = company?.legalName || 'Candidate portal';
  const [logoFailed, setLogoFailed] = useState(false);
  return (
    <header className="sticky top-0 z-30 border-b border-[#e0e8eb] bg-white">
      <div className="flex h-16 w-full items-center justify-between gap-4 px-4 sm:h-[76px] sm:px-8">
        <div className="flex min-w-0 items-center gap-3 sm:gap-4">
          {!logoFailed ? (
            // Company Profile's logo, else the app's own; shown at one small size.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={company?.logoUrl || APP_LOGO}
              alt={`${name} logo`}
              onError={() => setLogoFailed(true)}
              className="h-10 w-auto max-w-[110px] shrink-0 object-contain sm:h-[58px] sm:max-w-[150px]"
            />
          ) : (
            <span className="shrink-0 rounded-[7px] border-2 px-2 text-xl font-black tracking-tight text-[#c5263e] sm:text-[25px]" aria-hidden="true">
              {initialsOf(name)}
            </span>
          )}
          <div className="min-w-0 border-l border-[#e0e8eb] pl-3 sm:pl-4">
            <strong className="block truncate text-xs sm:text-base">{name}</strong>
            {company?.tagline && (
              <small className="block truncate text-[10px] sm:text-xs" style={{ color: MUTED }}>
                {company.tagline}
              </small>
            )}
          </div>
        </div>
        <span className="hidden shrink-0 text-xs font-bold uppercase tracking-wide md:inline" style={{ color: '#176b70' }}>
          People &amp; Culture / Your application
        </span>
      </div>
    </header>
  );
}

/* ── states of the link ───────────────────────────────────────────────────────────────────────── */

function ContactLine({ company }: { company: CompanyProfile | null }) {
  if (!company?.email && !company?.phone) return null;
  return (
    <div className="mt-6 flex flex-col items-center justify-center gap-2 text-sm sm:flex-row sm:gap-5">
      {company.email && (
        <a href={`mailto:${company.email}`} className="inline-flex items-center gap-1.5 hover:underline" style={{ color: TEAL }}>
          <Mail className="h-4 w-4" /> {company.email}
        </a>
      )}
      {company.phone && (
        <a href={`tel:${company.phone.replace(/\s+/g, '')}`} className="inline-flex items-center gap-1.5 hover:underline" style={{ color: TEAL }}>
          <Phone className="h-4 w-4" /> {company.phone}
        </a>
      )}
    </div>
  );
}

function LinkProblem({ failure, company, onRetry }: { failure: { message: string; state: LinkState }; company: CompanyProfile | null; onRetry: () => void }) {
  const Icon =
    failure.state === 'expired' ? TimerOff : failure.state === 'closed' ? Lock : failure.state === 'invalid' ? Link2Off : failure.state === 'submitted' ? CheckCircle2 : AlertTriangle;
  const title =
    failure.state === 'expired'
      ? 'This link has expired'
      : failure.state === 'closed'
        ? 'This link is closed'
        : failure.state === 'invalid'
          ? 'This link is not valid'
          : failure.state === 'submitted'
            ? 'Your answers are in'
            : 'Something went wrong';
  return (
    <div className="rounded-[20px] border border-[#dfe8eb] bg-white px-5 py-10 text-center sm:px-10">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#e4f3f2]">
        <Icon className="h-6 w-6" style={{ color: TEAL }} />
      </div>
      <h1 className="mt-4 text-lg font-semibold">{title}</h1>
      <p className="mx-auto mt-1 max-w-md text-sm text-slate-600">{failure.message}</p>
      {failure.state === 'error' && (
        <Button variant="outline" className="mt-4" onClick={onRetry}>
          Try again
        </Button>
      )}
      <ContactLine company={company} />
    </div>
  );
}

function ThankYou({ firstName, company, submittedAt }: { firstName: string; company: CompanyProfile | null; submittedAt: string | null }) {
  const companyName = company?.legalName || 'company';
  return (
    <section className="mt-6 rounded-[20px] border border-[#cfe9df] bg-white px-5 py-10 text-center sm:mt-10 sm:px-10" role="status">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#e0f5ed]">
        <CheckCircle2 className="h-7 w-7 text-[#13715c]" />
      </div>
      <h1 className="mt-4 text-xl font-bold sm:text-2xl">Thank you, {firstName}.</h1>
      <p className="mx-auto mt-2 max-w-md text-sm text-[#496373]">
        Your answers have reached the {companyName} HR team{submittedAt ? ` (${prettyDate(submittedAt)})` : ''}. They will review your application and
        contact you about what happens next.
      </p>
      <p className="mx-auto mt-3 max-w-md text-xs" style={{ color: MUTED }}>
        You can close this page. There is nothing more to do here.
      </p>
      <ContactLine company={company} />
    </section>
  );
}

/* ── the questions ────────────────────────────────────────────────────────────────────────────── */

function QuestionForm({ view, token, company }: { view: ScreeningPortalView; token: string; company: CompanyProfile | null }) {
  const [values, setValues] = useState<Record<string, AnswerValue>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState('');
  const [done, setDone] = useState<{ at: string } | null>(null);
  const [closed, setClosed] = useState<{ message: string; state: LinkState } | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const basis = view.amountPeriod === 'per month' ? 'monthly' : 'annual';
  const companyName = company?.legalName || 'company';
  const requiredCount = view.questions.filter(question => question.required).length;
  const answeredCount = view.questions.filter(question => answered(values[question.id])).length;
  const percent = view.questions.length ? Math.round((answeredCount / view.questions.length) * 100) : 0;
  const requiredLeft = view.questions.filter(question => question.required && !answered(values[question.id])).length;
  const progressBar = (
    <div
      className="h-[7px] flex-1 overflow-hidden rounded-lg bg-[#e2eeed]"
      role="progressbar"
      aria-label="Questions answered"
      aria-valuemin={0}
      aria-valuemax={view.questions.length}
      aria-valuenow={answeredCount}
    >
      <div className="h-full rounded-lg transition-all duration-300 motion-reduce:transition-none" style={{ width: `${percent}%`, background: '#147d83' }} />
    </div>
  );
  // The browser's check mirrors the server's (which has the last word, with the exact limits).
  const asQuestions = useMemo(
    () => view.questions.map(question => ({ ...question, options: question.options, help: question.help ?? undefined, mapsTo: null })),
    [view.questions],
  );

  const set = (id: string, value: AnswerValue) => {
    setValues(current => ({ ...current, [id]: value }));
    setErrors(current => {
      if (!current[id]) return current;
      const next = { ...current };
      delete next[id];
      return next;
    });
    setConfirming(false);
  };

  const focusFirstError = (found: Record<string, string>) => {
    const first = view.questions.find(question => found[question.id]);
    if (!first) return;
    const element = formRef.current?.querySelector<HTMLElement>(`[data-question="${first.id}"]`);
    element?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
  };

  const review = () => {
    setProblem('');
    const check = checkScreeningAnswers(asQuestions, values, { ctcBasis: basis });
    setErrors(check.errors);
    if (Object.keys(check.errors).length) {
      setConfirming(false);
      focusFirstError(check.errors);
      return;
    }
    setConfirming(true);
  };

  const send = async () => {
    setSending(true);
    setProblem('');
    try {
      const response = await fetch('/api/hr/screening/portal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, answers: values }),
      });
      const data = (await response.json().catch(() => ({}))) as { submittedAt?: string; error?: string; errors?: Record<string, string>; state?: LinkState };
      if (response.ok) {
        setDone({ at: data.submittedAt || new Date().toISOString() });
        window.scrollTo({ top: 0 });
        return;
      }
      if (data.errors && Object.keys(data.errors).length) {
        setErrors(data.errors);
        setConfirming(false);
        focusFirstError(data.errors);
        setProblem('Some answers need another look. They are marked below.');
        return;
      }
      if (data.state && data.state !== 'error') {
        setClosed({ message: data.error || 'This link can no longer be used.', state: data.state });
        return;
      }
      setProblem(data.error || 'Your answers did not go through. Please try again.');
    } catch {
      setProblem('Your answers did not go through. Check your connection and try again.');
    } finally {
      setSending(false);
    }
  };

  if (done) {
    return (
      <div className="mx-auto max-w-3xl">
        <ThankYou firstName={view.firstName} company={company} submittedAt={done.at} />
      </div>
    );
  }
  if (closed) {
    return (
      <div className="mx-auto mt-6 max-w-3xl sm:mt-10">
        <LinkProblem failure={closed} company={company} onRetry={() => setClosed(null)} />
      </div>
    );
  }

  return (
    <>
      {/* Greeting */}
      <section className="mt-4 overflow-hidden rounded-3xl sm:mt-7" style={{ background: 'linear-gradient(115deg,#e9f5f1,#f5efdf)' }}>
        <div className="px-5 py-6 sm:px-9 sm:py-8">
          <Eyebrow>Your application{view.designation ? ` · ${view.designation}` : ''}</Eyebrow>
          <h1 className="my-2.5 text-[27px] font-bold leading-[1.15] tracking-[-1px] sm:text-[36px]">Hello, {view.firstName}.</h1>
          <p className="max-w-[720px] whitespace-pre-line text-[#496373]">
            {view.intro ||
              `Please answer a few questions about your application${view.designation ? ` for the ${view.designation} position` : ''}. You can submit only once.`}
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            <Chip>
              {view.questions.length} question{view.questions.length === 1 ? '' : 's'}
              {requiredCount ? ` · ${requiredCount} required` : ''}
            </Chip>
            {view.expiresAt && (
              <Chip icon={<Clock className="h-3.5 w-3.5" />}>
                Open until <b className="ml-1">{prettyDate(view.expiresAt)}</b>
              </Chip>
            )}
          </div>
        </div>
      </section>

      {/* Phones: progress pinned under the header. Wider screens show it in the side panel. */}
      <div className="sticky top-16 z-20 -mx-1 mt-4 px-1 py-2 sm:top-[76px] md:hidden" style={{ background: PAGE_BG }}>
        <div className="flex items-center gap-3 rounded-[14px] border border-[#dfe8eb] bg-white px-4 py-2.5">
          <span className="shrink-0 text-xs font-semibold" aria-live="polite">
            {answeredCount} of {view.questions.length} answered
          </span>
          {progressBar}
        </div>
      </div>

      <form
        ref={formRef}
        noValidate
        className="mt-2 grid grid-cols-1 gap-4 md:mt-5 md:grid-cols-[minmax(0,1fr)_270px] md:items-start md:gap-6 lg:grid-cols-[minmax(0,1fr)_310px]"
        onSubmit={event => {
          event.preventDefault();
          if (confirming) void send();
          else review();
        }}
      >
        {/* Two columns from xl up; long answers and long option lists take the whole row. */}
        <div className="grid min-w-0 grid-cols-1 gap-3 xl:grid-cols-2">
          {view.questions.map((question, index) => (
            <QuestionCard
              key={question.id}
              number={index + 1}
              question={question}
              value={values[question.id] ?? ''}
              error={errors[question.id]}
              amountPeriod={view.amountPeriod}
              disabled={sending}
              wide={question.type === 'longText' || (question.type === 'choice' && (question.options?.length ?? 0) > 4)}
              onChange={value => set(question.id, value)}
            />
          ))}
        </div>

        <aside className="flex min-w-0 flex-col gap-3 md:sticky md:top-[94px]">
          <section className="hidden rounded-[15px] border border-[#dfe8eb] bg-white p-[18px] md:block">
            <Eyebrow>Your progress</Eyebrow>
            <p className="mt-2 text-[26px] font-bold leading-none tabular-nums" aria-live="polite">
              {answeredCount}
              <span className="text-base font-semibold text-[#6c818c]"> of {view.questions.length} answered</span>
            </p>
            <div className="mt-3 flex">{progressBar}</div>
            <p className="mt-2.5 text-xs" style={{ color: MUTED }}>
              {requiredLeft ? `${requiredLeft} required question${requiredLeft === 1 ? '' : 's'} still to answer.` : 'Every required question is answered.'}
            </p>
          </section>

          <section className="rounded-[15px] border border-[#dfe8eb] bg-white p-[18px]">
            {confirming ? (
              <div className="space-y-3" role="alertdialog" aria-label="Send your answers">
                <div>
                  <strong className="text-sm">Send your answers now?</strong>
                  <p className="mt-0.5 text-xs" style={{ color: MUTED }}>
                    You can submit only once. After this the answers cannot be changed here.
                  </p>
                </div>
                <div className="flex flex-col-reverse gap-2">
                  <Button type="button" variant="outline" disabled={sending} onClick={() => setConfirming(false)}>
                    Go back and check
                  </Button>
                  <button
                    type="submit"
                    disabled={sending}
                    className="inline-flex items-center justify-center gap-2 rounded-[9px] px-[18px] py-3 text-[13px] font-semibold text-white transition-colors disabled:opacity-60"
                    style={{ background: TEAL }}
                  >
                    {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Yes, send my answers
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-stretch gap-3">
                <div className="min-w-0">
                  <strong className="text-sm">Ready to send?</strong>
                  <p className="text-xs" style={{ color: MUTED }}>
                    Your answers go to the {companyName} HR team. You will be asked to confirm.
                  </p>
                </div>
                <button
                  type="submit"
                  className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[9px] px-[18px] py-3 text-[13px] font-semibold text-white"
                  style={{ background: TEAL }}
                >
                  Submit answers <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            )}
            {problem && (
              <p role="alert" className="mt-3 text-[13px] text-rose-700">
                {problem}
              </p>
            )}
          </section>

          <p className="flex items-start gap-1.5 px-1 text-xs" style={{ color: '#6c818c' }}>
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
            <span>Your answers go only to the {companyName} HR team and are used only for your application.</span>
          </p>
        </aside>
      </form>
    </>
  );
}

function QuestionCard({
  number,
  question,
  value,
  error,
  amountPeriod,
  disabled,
  wide = false,
  onChange,
}: {
  number: number;
  question: ScreeningPortalQuestion;
  value: AnswerValue;
  error?: string;
  amountPeriod: string;
  disabled: boolean;
  /** Takes the whole row when the questions run in two columns. */
  wide?: boolean;
  onChange: (value: AnswerValue) => void;
}) {
  const inputId = `screening-${question.id}`;
  const helpId = question.help ? `${inputId}-help` : undefined;
  const errorId = error ? `${inputId}-error` : undefined;
  const describedBy = [helpId, errorId].filter(Boolean).join(' ') || undefined;
  const field = 'h-11 rounded-[10px] border-[#cfdde3] bg-[#fbfdfd] text-[15px]';

  const choiceButtons = (options: Array<{ value: string; label: string }>) => (
    <div role="radiogroup" aria-labelledby={`${inputId}-label`} aria-describedby={describedBy} className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      {options.map(option => {
        const on = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={disabled}
            onClick={() => onChange(on && !question.required ? '' : option.value)}
            className={cn(
              'min-h-11 rounded-[10px] border px-3.5 py-2.5 text-left text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#479ea8]',
              on ? 'border-[#16777b] bg-[#e4f3f2] text-[#0f5e62]' : 'border-[#cfdde3] bg-white text-[#2c4a5c] hover:border-[#16777b]',
            )}
          >
            <span className="flex items-center gap-2">
              <span
                className={cn('grid h-4 w-4 shrink-0 place-items-center rounded-full border', on ? 'border-[#16777b]' : 'border-[#a8bcc5]')}
                aria-hidden="true"
              >
                {on && <span className="h-2 w-2 rounded-full bg-[#16777b]" />}
              </span>
              {option.label}
            </span>
          </button>
        );
      })}
    </div>
  );

  let control: ReactNode;
  switch (question.type) {
    case 'longText':
      control = (
        <Textarea
          id={inputId}
          rows={4}
          maxLength={2000}
          value={value}
          disabled={disabled}
          aria-describedby={describedBy}
          aria-invalid={Boolean(error)}
          onChange={event => onChange(event.target.value)}
          className="rounded-[10px] border-[#cfdde3] bg-[#fbfdfd] text-[15px]"
        />
      );
      break;
    case 'number':
      control = (
        <Input
          id={inputId}
          type="text"
          inputMode="decimal"
          value={value}
          disabled={disabled}
          aria-describedby={describedBy}
          aria-invalid={Boolean(error)}
          onChange={event => onChange(event.target.value)}
          className={cn(field, 'max-w-[220px] tabular-nums')}
        />
      );
      break;
    case 'amount':
      control = (
        <div className="relative flex max-w-[320px] items-center">
          <span className="pointer-events-none absolute left-3.5 text-[15px] text-[#647b89]">₹</span>
          <Input
            id={inputId}
            type="text"
            inputMode="numeric"
            value={value}
            disabled={disabled}
            aria-describedby={describedBy}
            aria-invalid={Boolean(error)}
            onChange={event => onChange(event.target.value)}
            className={cn(field, 'pl-8 pr-24 tabular-nums')}
          />
          <span className="pointer-events-none absolute right-3.5 text-xs text-[#647b89]">{amountPeriod}</span>
        </div>
      );
      break;
    case 'yesNo':
      control = choiceButtons([
        { value: 'yes', label: 'Yes' },
        { value: 'no', label: 'No' },
      ]);
      break;
    case 'choice':
      control = choiceButtons(question.options.map(option => ({ value: option, label: option })));
      break;
    case 'date':
      control = (
        <Input
          id={inputId}
          type="date"
          value={value}
          disabled={disabled}
          aria-describedby={describedBy}
          aria-invalid={Boolean(error)}
          onChange={event => onChange(event.target.value)}
          className={cn(field, 'max-w-[220px]')}
        />
      );
      break;
    default:
      control = (
        <Input
          id={inputId}
          type="text"
          maxLength={300}
          value={value}
          disabled={disabled}
          aria-describedby={describedBy}
          aria-invalid={Boolean(error)}
          onChange={event => onChange(event.target.value)}
          className={field}
        />
      );
  }

  const usesLabel = question.type !== 'yesNo' && question.type !== 'choice';
  return (
    <article
      data-question={question.id}
      className={cn('min-w-0 rounded-[15px] border bg-white p-4 sm:p-5', wide && 'xl:col-span-2', error ? 'border-rose-300' : answered(value) ? 'border-[#a9d3cf]' : 'border-[#dfe8eb]')}
    >
      <div className="mb-3 flex items-start gap-3">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[#e4f3f2] text-xs font-bold text-[#146b72]" aria-hidden="true">
          {number}
        </span>
        <div className="min-w-0 flex-1">
          {usesLabel ? (
            <label id={`${inputId}-label`} htmlFor={inputId} className="block break-words text-[15px] font-semibold leading-snug">
              {question.text}
              {question.required ? <RequiredMark /> : <OptionalMark />}
            </label>
          ) : (
            <p id={`${inputId}-label`} className="break-words text-[15px] font-semibold leading-snug">
              {question.text}
              {question.required ? <RequiredMark /> : <OptionalMark />}
            </p>
          )}
          {question.help && (
            <p id={helpId} className="mt-0.5 text-xs" style={{ color: MUTED }}>
              {question.help}
            </p>
          )}
        </div>
      </div>
      {control}
      {question.type === 'amount' && (
        <p className="mt-1.5 text-[11px]" style={{ color: MUTED }}>
          In rupees {amountPeriod}, digits only (for example {amountPeriod === 'per month' ? '45000' : '540000'}).
        </p>
      )}
      {error && (
        <p id={errorId} role="alert" className="mt-2 text-xs font-medium text-rose-700">
          {error}
        </p>
      )}
    </article>
  );
}

function RequiredMark() {
  return (
    <span className="ml-1 text-rose-600" aria-label="required" title="Required">
      *
    </span>
  );
}

function OptionalMark() {
  return <span className="ml-1.5 text-xs font-normal text-[#8aa0aa]">(optional)</span>;
}

function Eyebrow({ children }: { children: ReactNode }) {
  return <div className="text-[11px] font-extrabold uppercase tracking-[2px] text-[#16777b]">{children}</div>;
}

function Chip({ icon, children }: { icon?: ReactNode; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-[9px] bg-white/80 px-[11px] py-2 text-xs text-[#2c4a5c]">
      {icon}
      <span>{children}</span>
    </span>
  );
}
