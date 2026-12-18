'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CalendarDays,
  Check,
  Clock,
  FileText,
  Info,
  Link2Off,
  Loader2,
  Lock,
  Mail,
  Pause,
  Phone,
  Play,
  Plus,
  ShieldCheck,
  TimerOff,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { formatCompanyAddress, type CompanyProfile } from '@/lib/company-profile';
import {
  DOCUMENT_FILE_KIND_LABELS,
  DOCUMENT_LEVEL_CANDIDATE_LABELS,
  documentAcceptAttribute,
  documentFileProblem,
  formatFileSize,
  type DocumentLevel,
  type DocumentPortalItemView,
  type DocumentPortalView,
} from '@/lib/hr-document-portal';
import { cn } from '@/lib/utils';

/**
 * The candidate's document upload page (`/documents/<token>`, src/lib/hr-document-portal.ts), laid
 * out from the user's "Candidate onboarding" prototype: the company's header, a company card and the
 * onboarding journey beside the documents, a welcome banner, a progress ring, filter tabs, document
 * cards in two columns, and a submit bar.
 *
 * Public and unauthenticated: the candidate has no login, so everything goes through
 * `/api/hr/documents/portal` and `/api/hr/documents/upload|files`, and the token in the address is the
 * only credential. Files are saved the moment they are picked; "Submit documents" only tells HR the
 * candidate has finished. Phone first — most candidates open the email there and photograph the
 * document — and always light (`keep-light`): the candidate has no theme setting.
 */

type LinkState = 'invalid' | 'expired' | 'closed';
type Filter = 'all' | 'pending' | 'done';

const INK = '#17243c';
const MUTED = '#65758a';

/** Icon tiles cycle through these (tile background, icon colour), as in the prototype. */
const TILE_COLOURS: Array<[string, string]> = [
  ['#e6efff', '#3264c7'],
  ['#e0f6ef', '#16846d'],
  ['#fff0d9', '#a96a13'],
  ['#f0e8ff', '#8052c2'],
  ['#e6f2ff', '#28689e'],
  ['#ffe9ef', '#b74f77'],
];

const GROUPS: Array<{ key: DocumentLevel | 'mine'; title: string; hint: string }> = [
  { key: 'priority', title: DOCUMENT_LEVEL_CANDIDATE_LABELS.priority, hint: 'Please send these first' },
  { key: 'mandatory', title: DOCUMENT_LEVEL_CANDIDATE_LABELS.mandatory, hint: 'Needed before you join' },
  { key: 'optional', title: DOCUMENT_LEVEL_CANDIDATE_LABELS.optional, hint: 'Send these if you have them' },
  { key: 'mine', title: 'Added by you', hint: 'Documents you chose to send' },
];

/** A document the candidate still owes: nothing sent yet, too few files, or a re-upload asked for. */
const isOutstanding = (item: DocumentPortalItemView) => item.status === 'PENDING' || item.status === 'REJECTED' || item.status === 'REUPLOAD_REQUIRED';

/** Counts toward "required": priority and mandatory documents HR asked for and has not waived. */
const isRequired = (item: DocumentPortalItemView) => item.level !== 'optional' && item.addedBy !== 'candidate' && item.status !== 'WAIVED';

const prettyDate = (value: string | null | undefined, month: 'short' | 'long' = 'short') => {
  if (!value) return '';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00`) : new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('en-IN', { day: 'numeric', month, year: 'numeric' });
};

const shortDate = (value: string | null | undefined) => {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
};

async function readError(response: Response, fallback: string): Promise<string> {
  const data = (await response.json().catch(() => ({}))) as { error?: unknown };
  return typeof data.error === 'string' && data.error ? data.error : fallback;
}

/** "SEL" from "Siddhartha Engineering Limited": the mark shown when the company has no logo. */
function initialsOf(name: string): string {
  const letters = name
    .split(/\s+/)
    .filter(word => /^[A-Za-z]/.test(word))
    .slice(0, 3)
    .map(word => word[0].toUpperCase())
    .join('');
  return letters || 'HR';
}

export function DocumentPortalPage({ token }: { token: string }) {
  const [view, setView] = useState<DocumentPortalView | null>(null);
  const [company, setCompany] = useState<CompanyProfile | null>(null);
  const [failure, setFailure] = useState<{ message: string; state: LinkState | 'error' } | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(
    async (refresh = false) => {
      try {
        const response = await fetch(`/api/hr/documents/portal?token=${encodeURIComponent(token)}${refresh ? '&refresh=1' : ''}`, {
          cache: 'no-store',
        });
        const data = (await response.json().catch(() => ({}))) as {
          view?: DocumentPortalView;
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
    },
    [token],
  );

  useEffect(() => {
    // Loading the page's data on arrival is the point of this effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  return (
    <div className="keep-light min-h-screen text-[15px] leading-normal" style={{ background: '#f3f6fb', color: INK }}>
      <PortalHeader company={company} welcome={view?.welcome === true} />
      {loading ? (
        <div className="mx-auto mt-10 flex max-w-md items-center justify-center gap-2 rounded-2xl border border-[#e4e9f1] bg-white px-4 py-14 text-sm text-slate-600">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading your documents…
        </div>
      ) : failure ? (
        <div className="mx-auto max-w-2xl px-4 py-8">
          <LinkProblem failure={failure} company={company} onRetry={() => void load()} />
        </div>
      ) : view ? (
        <PortalBody view={view} token={token} company={company} onChanged={() => load(true)} />
      ) : null}
    </div>
  );
}

/* ── header ───────────────────────────────────────────────────────────────────────────────────── */

/** The app's own logo (public/logo.png), used when Settings › Company Profile has no logo uploaded. */
const APP_LOGO = '/logo.png';

function PortalHeader({ company, welcome }: { company: CompanyProfile | null; welcome: boolean }) {
  const name = company?.legalName || 'Candidate portal';
  const [logoFailed, setLogoFailed] = useState(false);
  const logo = company?.logoUrl || APP_LOGO;
  const note = company?.design?.letterhead?.headerNote?.trim();
  return (
    // Pinned: the company stays in view while the candidate scrolls the documents.
    <header className="sticky top-0 z-30 border-b border-[#e4e9f1] bg-white shadow-[0_1px_0_rgba(23,36,60,0.02)]">
      <div className="flex h-[60px] w-full items-center justify-between gap-4 px-4 sm:h-[76px] sm:px-7">
        <div className="flex min-w-0 items-center gap-3 sm:gap-4">
          {!logoFailed ? (
            // The company's logo: Company Profile's upload, else the app's own. next/image would need
            // the upload's host allow-listed, and the logo is shown at one small size anyway.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={logo}
              alt={`${name} logo`}
              onError={() => setLogoFailed(true)}
              className="h-10 w-auto max-w-[110px] shrink-0 object-contain sm:h-[60px] sm:max-w-[150px]"
            />
          ) : (
            <div
              className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-sm font-extrabold tracking-tight text-white sm:h-[46px] sm:w-[46px] sm:text-base"
              style={{ background: '#164d99' }}
              aria-hidden="true"
            >
              {initialsOf(name)}
            </div>
          )}
          <div className="min-w-0 border-l border-[#e4e9f1] pl-3 sm:pl-4">
            {note && <small className="hidden truncate text-[10px] font-semibold uppercase tracking-wide text-[#405cc1] md:block">{note}</small>}
            <strong className="block truncate text-[13px] sm:text-[17px]">{name}</strong>
            {company?.tagline && (
              <small className="hidden truncate text-xs sm:block" style={{ color: MUTED }}>
                {company.tagline}
              </small>
            )}
          </div>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-[10px] font-semibold sm:text-xs" style={{ background: '#e9f7f1', color: '#177552' }}>
          <span aria-hidden="true">●</span> {welcome ? 'Onboarding portal' : 'Candidate portal'}
        </span>
      </div>
    </header>
  );
}

/* ── states of the link ───────────────────────────────────────────────────────────────────────── */

function LinkProblem({
  failure,
  company,
  onRetry,
}: {
  failure: { message: string; state: LinkState | 'error' };
  company: CompanyProfile | null;
  onRetry: () => void;
}) {
  const Icon = failure.state === 'expired' ? TimerOff : failure.state === 'closed' ? Lock : failure.state === 'invalid' ? Link2Off : AlertTriangle;
  const title =
    failure.state === 'expired'
      ? 'This link has expired'
      : failure.state === 'closed'
        ? 'This link is closed'
        : failure.state === 'invalid'
          ? 'This link is not valid'
          : 'Something went wrong';
  return (
    <div className="rounded-[20px] border border-[#e4e9f1] bg-white px-5 py-10 text-center sm:px-10">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#edf2f8]">
        <Icon className="h-6 w-6 text-slate-600" />
      </div>
      <h1 className="mt-4 text-lg font-semibold">{title}</h1>
      <p className="mx-auto mt-1 max-w-md text-sm text-slate-600">{failure.message}</p>
      {failure.state === 'error' && (
        <Button variant="outline" className="mt-4" onClick={onRetry}>
          Try again
        </Button>
      )}
      {(company?.email || company?.phone) && (
        <div className="mt-6 flex flex-col items-center justify-center gap-2 text-sm sm:flex-row sm:gap-5">
          {company.email && (
            <a href={`mailto:${company.email}`} className="inline-flex items-center gap-1.5 text-[#2356b3] hover:underline">
              <Mail className="h-4 w-4" /> {company.email}
            </a>
          )}
          {company.phone && (
            <a href={`tel:${company.phone.replace(/\s+/g, '')}`} className="inline-flex items-center gap-1.5 text-[#2356b3] hover:underline">
              <Phone className="h-4 w-4" /> {company.phone}
            </a>
          )}
        </div>
      )}
    </div>
  );
}

/* ── the page ─────────────────────────────────────────────────────────────────────────────────── */

function PortalBody({
  view,
  token,
  company,
  onChanged,
}: {
  view: DocumentPortalView;
  token: string;
  company: CompanyProfile | null;
  onChanged: () => Promise<void>;
}) {
  const [filter, setFilter] = useState<Filter>('all');
  const [submitting, setSubmitting] = useState(false);
  const [submittedAt, setSubmittedAt] = useState<string | null>(view.submittedAt);
  const [submitMessage, setSubmitMessage] = useState<{ text: string; error: boolean } | null>(null);
  const companyName = company?.legalName || 'the company';

  const required = view.items.filter(isRequired);
  const requiredDone = required.filter(item => !isOutstanding(item)).length;
  const requiredLeft = required.length - requiredDone;
  const percent = required.length ? Math.round((requiredDone / required.length) * 100) : view.items.some(item => item.files.length) ? 100 : 0;
  const settled = required.filter(item => item.status === 'VERIFIED').length;
  const anySent = view.items.some(item => item.files.length > 0);
  const readyToSubmit = required.length ? requiredLeft === 0 : anySent;
  // The journey: sending (1) until every required document is in, then HR verifying (2), then joining (3).
  const step = requiredLeft > 0 || !anySent ? 1 : required.length && settled === required.length ? 3 : 2;

  const counts = {
    all: view.items.length,
    pending: view.items.filter(item => item.canUpload && isOutstanding(item)).length,
    done: view.items.filter(item => !isOutstanding(item)).length,
  };
  const shown = (item: DocumentPortalItemView) =>
    filter === 'all' ? true : filter === 'pending' ? item.canUpload && isOutstanding(item) : !isOutstanding(item);

  const groups = useMemo(
    () =>
      GROUPS.map(group => ({
        ...group,
        items: view.items.filter(item => (group.key === 'mine' ? item.addedBy === 'candidate' : item.addedBy !== 'candidate' && item.level === group.key)),
      })).filter(group => group.items.length > 0),
    [view.items],
  );
  // Tile colours follow the document's place in the whole list, so filtering does not repaint them.
  const colourIndex = useMemo(() => new Map(view.items.map((item, index) => [item.id, index])), [view.items]);
  const kinds = view.allowedKinds.map(kind => DOCUMENT_FILE_KIND_LABELS[kind]).join(', ');

  const submit = async () => {
    setSubmitting(true);
    setSubmitMessage(null);
    try {
      const response = await fetch('/api/hr/documents/portal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, action: 'submit' }),
      });
      if (!response.ok) {
        setSubmitMessage({ text: await readError(response, 'That did not go through. Please try again.'), error: true });
        return;
      }
      const data = (await response.json().catch(() => ({}))) as { submittedAt?: string };
      setSubmittedAt(data.submittedAt || new Date().toISOString());
      setSubmitMessage({ text: `Thank you. ${companyName} HR has been told your documents are ready to verify.`, error: false });
    } catch {
      setSubmitMessage({ text: 'That did not go through. Check your connection and try again.', error: true });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="my-3.5 flex w-full flex-col gap-4 px-4 sm:my-6 sm:px-7 md:grid md:grid-cols-[235px_minmax(0,1fr)] md:items-start md:gap-4 lg:grid-cols-[310px_minmax(0,1fr)] lg:gap-6 2xl:grid-cols-[340px_minmax(0,1fr)]">
      {/* On a phone the side column dissolves: the company card leads, the journey and help follow the documents. */}
      {/* From a tablet up the side column stays put under the header and scrolls on its own if it is taller than the screen. */}
      <aside className="contents md:sticky md:top-[92px] md:flex md:max-h-[calc(100vh-108px)] md:flex-col md:gap-[18px] md:self-start md:overflow-y-auto md:pb-1">
        <CompanyCard company={company} headline={view.texts.headline} welcome={view.welcome} className="order-first shrink-0 md:order-none" />
        <JourneyCard step={step} welcome={view.welcome} className="order-last shrink-0 md:order-none" />
        <SupportCard view={view} className="order-last shrink-0 md:order-none" />
      </aside>

      <main className="min-w-0">
        {/* Welcome */}
        <section
          className="relative overflow-hidden rounded-[22px] border border-[#dfe7fa] p-5 sm:p-7"
          style={{ background: 'linear-gradient(115deg,#e5efff,#f3edff 72%,#e6f7f5)' }}
        >
          <HeroArt className="absolute right-2 top-4 w-[76px] opacity-90 sm:right-5 sm:w-[110px] lg:w-[140px]" />
          <div className="relative max-w-[82%] sm:max-w-[76%]">
            <Eyebrow className="text-[#405cc1]">{view.welcome ? view.texts.welcome : 'Documents requested'}</Eyebrow>
            <h1 className="my-2 text-[25px] font-bold leading-tight tracking-tight sm:text-[32px]">Hello, {view.firstName}!</h1>
            <p className="text-[#52637e]">
              {view.welcome ? (
                <>
                  We&apos;re excited to welcome you{view.designation ? <> as <strong className="text-[#17243c]">{view.designation}</strong></> : null}. Complete your
                  documents to prepare for your first day.
                </>
              ) : (
                <>
                  {companyName} HR has asked for the documents below{view.designation ? <> for the <strong className="text-[#17243c]">{view.designation}</strong> position</> : null}.
                  Please upload them here.
                </>
              )}
            </p>
          </div>
          <div className="relative mt-5 flex flex-wrap gap-2">
            {view.welcome && view.joiningDate && (
              <DateChip icon={<CalendarDays className="h-3.5 w-3.5" />}>
                Joining: <b>{prettyDate(view.joiningDate)}</b>
              </DateChip>
            )}
            <DateChip icon={<Clock className="h-3.5 w-3.5" />}>
              {view.expiresAt ? (
                <>
                  Link expires: <b>{prettyDate(view.expiresAt)}</b>
                </>
              ) : (
                'Link open until HR closes it'
              )}
            </DateChip>
          </div>
          {view.message && (
            <p className="relative mt-4 whitespace-pre-line rounded-xl border border-white bg-white/75 px-3.5 py-2.5 text-sm text-[#304363]">{view.message}</p>
          )}
        </section>

        {/* Progress */}
        <section className="mt-[18px] flex items-center gap-4 rounded-[17px] border border-[#e4e9f1] bg-white p-3.5 sm:gap-[18px] sm:p-5">
          <ProgressRing percent={percent} />
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-bold">Your document checklist</h2>
            <p className="mb-2 mt-0.5 text-[13px] text-[#66758b]" aria-live="polite">
              {required.length
                ? `${requiredDone} of ${required.length} required document${required.length === 1 ? '' : 's'} sent${settled ? ` · ${settled} verified by HR` : ''}`
                : view.items.length
                  ? 'Every document here is optional — send what you have.'
                  : 'HR has not listed any documents yet.'}
            </p>
            <div
              className="h-[7px] overflow-hidden rounded-xl bg-[#eaf0f8]"
              role="progressbar"
              aria-label="Required documents sent"
              aria-valuemin={0}
              aria-valuemax={required.length || 1}
              aria-valuenow={requiredDone}
            >
              <div className="h-full rounded-xl transition-all duration-300" style={{ width: `${percent}%`, background: 'linear-gradient(90deg,#3764e5,#20b6ab)' }} />
            </div>
          </div>
        </section>

        {/* Documents */}
        {/* The list heading and its filter stay under the pinned header while the documents scroll. */}
        <div className="sticky top-[60px] z-20 -mx-1 mb-2 mt-4 flex flex-wrap items-center justify-between gap-2.5 px-1 py-2.5 sm:top-[76px]" style={{ background: '#f3f6fb' }}>
          <h2 className="text-[19px] font-bold">
            Documents <small className="text-xs font-normal" style={{ color: MUTED }}>· {view.items.length}</small>
          </h2>
          <div className="flex gap-1 rounded-[10px] bg-[#e8edf5] p-1" role="group" aria-label="Filter documents">
            {(['all', 'pending', 'done'] as const).map(key => (
              <button
                key={key}
                type="button"
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
                className={cn(
                  'rounded-[7px] px-2.5 py-1.5 text-xs transition-colors',
                  filter === key ? 'bg-white font-bold text-[#1d4fa4] shadow-sm' : 'text-[#5c6b80] hover:text-[#1d4fa4]',
                )}
              >
                {key === 'all' ? 'All' : key === 'pending' ? 'Pending' : 'Done'} <span className="opacity-70">{counts[key]}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="mb-3.5 flex items-start gap-2.5 rounded-[11px] border border-[#dce9fc] bg-[#eaf3ff] px-3.5 py-2.5 text-xs text-[#315a92]">
          <Info className="mt-px h-4 w-4 shrink-0" />
          <span>
            {kinds} · Maximum {view.maxFileMb} MB per file. Use your phone camera to capture a clear image. Each file is saved as soon as you choose it.
          </span>
        </div>
        {view.intro && <p className="mb-3.5 whitespace-pre-line text-sm leading-relaxed text-[#52637e]">{view.intro}</p>}

        <div className="space-y-5">
          {groups.map(group => {
            const items = group.items.filter(shown);
            if (!items.length) return null;
            return (
              <section key={group.key} aria-label={group.title}>
                {groups.length > 1 && (
                  <div className="mb-2 flex items-baseline justify-between gap-3 px-0.5">
                    <h3 className={cn('text-[13px] font-bold uppercase tracking-wide', group.key === 'priority' ? 'text-[#a96a13]' : 'text-[#53657e]')}>
                      {group.title} <span className="font-normal normal-case tracking-normal" style={{ color: MUTED }}>· {items.length}</span>
                    </h3>
                    <span className="text-[11px]" style={{ color: MUTED }}>
                      {group.hint}
                    </span>
                  </div>
                )}
                <div className="grid grid-cols-1 gap-[13px] lg:grid-cols-2 2xl:grid-cols-3">
                  {items.map(item => (
                    <DocumentCard
                      key={item.id}
                      item={item}
                      token={token}
                      view={view}
                      colours={TILE_COLOURS[(colourIndex.get(item.id) ?? 0) % TILE_COLOURS.length]}
                      onChanged={onChanged}
                    />
                  ))}
                </div>
              </section>
            );
          })}
          {groups.every(group => !group.items.some(shown)) && (
            <p className="rounded-2xl border border-dashed border-[#cbd7e9] bg-white px-4 py-8 text-center text-sm" style={{ color: MUTED }}>
              {filter === 'pending' ? 'Nothing pending — well done.' : filter === 'done' ? 'Nothing sent yet.' : 'HR has not listed any documents yet. Please check back later.'}
            </p>
          )}
          {view.allowAdditions && view.additionsLeft > 0 && filter !== 'done' && <AddDocumentCard token={token} view={view} onChanged={onChanged} />}
        </div>

        {/* Submit */}
        <section className="mt-5 flex flex-col items-stretch justify-between gap-4 rounded-2xl border border-[#e1e7f0] bg-white px-5 py-[17px] sm:flex-row sm:items-center">
          <div className="min-w-0">
            <strong className="text-sm">
              {readyToSubmit
                ? submittedAt
                  ? `Submitted to HR on ${prettyDate(submittedAt, 'long')}`
                  : 'All required documents are ready'
                : `Complete the required documents · ${requiredLeft} left`}
            </strong>
            <div>
              <small className="text-xs" style={{ color: MUTED }}>
                {readyToSubmit
                  ? submittedAt
                    ? 'HR will verify them and contact you. You can still add or replace files until a document is verified.'
                    : 'Your files are already saved. Press Submit to let HR know you have finished.'
                  : 'Your files are saved as you go — come back any time before the link expires.'}
              </small>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={!readyToSubmit || submitting}
            className="inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-[10px] px-[19px] py-3 text-sm font-bold transition-colors disabled:cursor-not-allowed"
            style={readyToSubmit && !submitting ? { background: '#2758c7', color: '#fff' } : { background: '#dce3ef', color: '#75839a' }}
          >
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            {submittedAt && readyToSubmit ? 'Tell HR again' : 'Submit documents'} <ArrowRight className="h-4 w-4" />
          </button>
        </section>
        {submitMessage && (
          <p role="status" className={cn('mt-3 text-[13px]', submitMessage.error ? 'text-rose-700' : 'text-[#325a97]')}>
            {submitMessage.text}
          </p>
        )}

      </main>

      {/* Last on every screen — after the journey and help cards on a phone. */}
      <footer className="order-last px-2 pb-6 pt-2 text-center text-[11px] text-[#8490a2] md:col-span-2">
        <p className="inline-flex items-start gap-1.5 text-left">
          <ShieldCheck className="mt-px h-3.5 w-3.5 shrink-0 text-emerald-600" />
          <span>Your documents go only to {companyName} HR. They are stored privately and used only for your hiring and joining.</span>
        </p>
        <p className="mt-2">{companyName} · {view.welcome ? 'Candidate onboarding' : 'Candidate documents'}</p>
      </footer>
    </div>
  );
}

/* ── side column ──────────────────────────────────────────────────────────────────────────────── */

function CompanyCard({ company, headline, welcome, className }: { company: CompanyProfile | null; headline: string; welcome: boolean; className?: string }) {
  const address = company ? formatCompanyAddress(company) : '';
  return (
    <section className={cn('overflow-hidden rounded-[20px] text-white', className)} style={{ background: '#102b51' }}>
      <div className="hidden h-[160px] md:block lg:h-[190px]">
        <AnimatedTowerArt />
      </div>
      <div className="px-[18px] py-[15px] md:p-[23px]">
        <Eyebrow className="text-[#7dd9da]">{welcome ? 'Your new workplace' : 'About us'}</Eyebrow>
        {/* One sentence a line, as the prototype breaks it. */}
        <h2 className="my-1.5 whitespace-pre-line text-[19px] font-bold leading-tight md:my-2.5 md:text-2xl">{headline.replace(/\.\s+(?=\S)/g, '.\n')}</h2>
        {company?.tagline && <p className="my-1.5 text-[13px] text-[#c2d2e6]">{company.tagline}</p>}
        {address && (
          <>
            <hr className="my-4 hidden border-0 border-t md:block" style={{ borderColor: 'rgba(255,255,255,0.14)' }} />
            <small className="mt-3 block text-[11px] font-semibold tracking-wide text-[#8fc6e2] md:mt-0">HEAD OFFICE</small>
            <p className="mt-1 whitespace-pre-line text-[13px] text-[#c2d2e6]">{address}</p>
          </>
        )}
      </div>
    </section>
  );
}

function JourneyCard({ step, welcome, className }: { step: 1 | 2 | 3; welcome: boolean; className?: string }) {
  // Joining is promised only to a candidate who has been appointed (see DocumentPortalView.welcome).
  const steps = welcome ? ['Document submission', 'HR verification', 'Joining formalities'] : ['Document submission', 'HR verification', 'HR gets back to you'];
  return (
    <section className={cn('rounded-[17px] border border-[#e4e9f1] bg-white p-5', className)}>
      <h3 className="mb-3.5 text-[15px] font-bold">{welcome ? 'Your onboarding journey' : 'What happens next'}</h3>
      <ol className="space-y-3.5">
        {steps.map((label, index) => {
          const number = index + 1;
          const done = number < step;
          const active = number === step;
          return (
            <li key={label} className={cn('flex items-center gap-3 text-[13px]', active ? 'font-bold text-[#145ac0]' : done ? 'text-[#14734c]' : 'text-[#53657e]')}>
              <span
                className="grid h-[29px] w-[29px] shrink-0 place-items-center rounded-full text-xs font-bold"
                style={done ? { background: '#e4f8ee', color: '#14734c' } : active ? { background: '#e0edff', color: '#145ac0' } : { background: '#edf2f8', color: '#74849b' }}
              >
                {done ? <Check className="h-3.5 w-3.5" /> : number}
              </span>
              {label}
              {active && <span className="sr-only">(current step)</span>}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function SupportCard({ view, className }: { view: DocumentPortalView; className?: string }) {
  return (
    <section className={cn('rounded-[17px] border border-[#e4e9f1] bg-white p-5 text-[13px] text-[#53657e]', className)}>
      <h3 className="mb-2 text-[15px] font-bold text-[#17243c]">Need assistance?</h3>
      <p className="whitespace-pre-line">{view.texts.support}</p>
      <div className="mt-3 space-y-1.5">
        <p className="font-semibold text-[#17243c]">{view.contact.name}</p>
        {view.contact.email && (
          <a href={`mailto:${view.contact.email}`} className="flex min-w-0 items-center gap-1.5 text-[#2356b3] hover:underline">
            <Mail className="h-3.5 w-3.5 shrink-0" /> <span className="truncate">{view.contact.email}</span>
          </a>
        )}
        {view.contact.phone && (
          <a href={`tel:${view.contact.phone.replace(/\s+/g, '')}`} className="flex items-center gap-1.5 text-[#2356b3] hover:underline">
            <Phone className="h-3.5 w-3.5 shrink-0" /> {view.contact.phone}
          </a>
        )}
      </div>
    </section>
  );
}

/* ── one document ─────────────────────────────────────────────────────────────────────────────── */

function statusChip(item: DocumentPortalItemView): { label: string; background: string; color: string } {
  switch (item.status) {
    case 'VERIFIED':
      return { label: '✓ Verified', background: '#e4f8ee', color: '#14734c' };
    case 'UPLOADED':
      return { label: '✓ Sent', background: '#e4f8ee', color: '#14734c' };
    case 'UNDER_VERIFICATION':
      return { label: 'Being checked', background: '#e8eeff', color: '#3550b5' };
    case 'REJECTED':
    case 'REUPLOAD_REQUIRED':
      return { label: 'Upload again', background: '#ffe9e9', color: '#b42318' };
    case 'WAIVED':
      return { label: 'Not needed', background: '#f0f3f8', color: '#65758b' };
    default:
      if (item.files.length > 0) return { label: `${item.files.length} of ${item.minFiles} sent`, background: '#fff4e0', color: '#a96a13' };
      return item.level === 'priority'
        ? { label: DOCUMENT_LEVEL_CANDIDATE_LABELS.priority, background: '#fff0d9', color: '#a96a13' }
        : { label: item.addedBy === 'candidate' ? 'Added by you' : DOCUMENT_LEVEL_CANDIDATE_LABELS[item.level], background: '#f0f3f8', color: '#65758b' };
  }
}

/** Which picture a document gets, from its name. */
function iconKind(name: string): 'id' | 'home' | 'bank' | 'edu' | 'photo' | 'file' {
  const lower = name.toLowerCase();
  if (/photo|picture/.test(lower)) return 'photo';
  if (/address|residen|utility/.test(lower)) return 'home';
  if (/bank|salary|slip|pf\b|esic|uan|cheque|passbook|statement|form 16/.test(lower)) return 'bank';
  if (/education|qualif|degree|mark|diploma|certificat|school|college/.test(lower)) return 'edu';
  if (/aadhaar|aadhar|pan\b|pan card|passport|visa|voter|licen[cs]e|identity|\bid\b/.test(lower)) return 'id';
  return 'file';
}

function DocIcon({ kind }: { kind: ReturnType<typeof iconKind> }) {
  const common = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  return (
    <svg viewBox="0 0 24 24" className="h-[23px] w-[23px]" aria-hidden="true" {...common}>
      {kind === 'id' && (
        <>
          <rect x="3" y="5" width="18" height="14" rx="3" />
          <circle cx="9" cy="11" r="2" />
          <path d="M6 16c0-4 6-4 6 0m3-6h3m-3 4h3" />
        </>
      )}
      {kind === 'home' && <path d="m3 10 9-7 9 7v10H3zm6 10v-7h6v7" />}
      {kind === 'bank' && <path d="m3 8 9-5 9 5v2H3zm2 11h14M7 10v7m5-7v7m5-7v7M3 21h18" />}
      {kind === 'edu' && <path d="m2 8 10-5 10 5-10 5zm4 2v6q6 5 12 0v-6m4-2v8" />}
      {kind === 'photo' && (
        <>
          <rect x="3" y="5" width="18" height="15" rx="3" />
          <circle cx="12" cy="11" r="3" />
          <path d="m5 18 4-4 3 3 4-5 5 6" />
        </>
      )}
      {kind === 'file' && <path d="M5 3h9l5 5v13H5zm9 0v6h5M8 13h8m-8 4h8" />}
    </svg>
  );
}

function DocumentCard({
  item,
  token,
  view,
  colours,
  onChanged,
}: {
  item: DocumentPortalItemView;
  token: string;
  view: DocumentPortalView;
  colours: [string, string];
  onChanged: () => Promise<void>;
}) {
  const [busy, setBusy] = useState<'upload' | string | null>(null);
  const [error, setError] = useState('');
  const chip = statusChip(item);
  const room = Math.max(0, item.maxFiles - item.files.length);
  const multi = item.minFiles > 1 || item.maxFiles > 1;
  const outstanding = isOutstanding(item);
  const settledLook = item.status === 'VERIFIED' || item.status === 'UPLOADED';

  const subline = [
    item.addedBy === 'candidate' ? 'Added by you' : DOCUMENT_LEVEL_CANDIDATE_LABELS[item.level],
    item.minFiles > 1 ? `${item.minFiles} files needed${item.maxFiles > item.minFiles ? `, up to ${item.maxFiles}` : ''}` : item.maxFiles > 1 ? `Up to ${item.maxFiles} files` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const upload = async (picked: File[]) => {
    setError('');
    if (!picked.length) return;
    if (picked.length > room) {
      setError(room === 0 ? 'This document already has all its files. Remove one to add another.' : `You can add ${room} more file${room === 1 ? '' : 's'} here.`);
      return;
    }
    for (const file of picked) {
      const problem = documentFileProblem({ name: file.name, type: file.type, size: file.size }, view);
      if (problem) {
        setError(`${file.name}: ${problem}`);
        return;
      }
    }
    setBusy('upload');
    try {
      const form = new FormData();
      form.set('token', token);
      form.set('documentId', item.id);
      for (const file of picked) form.append('file', file, file.name);
      const response = await fetch('/api/hr/documents/upload', { method: 'POST', body: form });
      if (!response.ok) {
        setError(await readError(response, 'The upload did not go through. Please try again.'));
        return;
      }
      await onChanged();
    } catch {
      setError('The upload did not go through. Check your connection and try again.');
    } finally {
      setBusy(null);
    }
  };

  const remove = async (fileId: string) => {
    setError('');
    setBusy(fileId);
    try {
      const response = await fetch('/api/hr/documents/files', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, documentId: item.id, fileId }),
      });
      if (!response.ok) {
        setError(await readError(response, 'The file could not be removed. Please try again.'));
        return;
      }
      await onChanged();
    } catch {
      setError('The file could not be removed. Check your connection and try again.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <article
      className={cn(
        'min-w-0 rounded-2xl border bg-white p-4 transition-shadow hover:shadow-[0_4px_18px_rgba(23,58,112,0.06)]',
        item.remarks ? 'border-rose-200' : item.level === 'priority' && outstanding ? 'border-[#f3d9a8]' : 'border-[#e1e7f0] hover:border-[#a9bce6]',
      )}
    >
      <div className="flex items-center gap-[11px]">
        <div className="grid h-[42px] w-[42px] shrink-0 place-items-center rounded-xl" style={{ background: colours[0], color: colours[1] }}>
          <DocIcon kind={iconKind(item.documentType)} />
        </div>
        <div className="min-w-0 flex-1">
          <h4 className="break-words text-sm font-semibold leading-snug">{item.documentType}</h4>
          <small className="block text-[11px]" style={{ color: MUTED }}>
            {subline}
          </small>
        </div>
        <span className="ml-auto shrink-0 whitespace-nowrap rounded-full px-[7px] py-1 text-[10px] font-semibold" style={{ background: chip.background, color: chip.color }}>
          {chip.label}
        </span>
      </div>

      {(item.note || (item.dueDate && outstanding)) && (
        <div className="mt-2.5 space-y-1 text-xs text-[#53657e]">
          {item.note && (
            <p className="flex items-start gap-1.5">
              <Info className="mt-px h-3.5 w-3.5 shrink-0 text-[#9aa8bb]" />
              <span className="whitespace-pre-line">{item.note}</span>
            </p>
          )}
          {item.dueDate && outstanding && (
            <p className={cn('flex items-center gap-1.5', item.level === 'priority' ? 'font-medium text-[#a96a13]' : '')}>
              <CalendarDays className="h-3.5 w-3.5 shrink-0" /> Please send by {prettyDate(item.dueDate, 'long')}
            </p>
          )}
        </div>
      )}

      {item.remarks && (
        <div className="mt-2.5 flex items-start gap-2 rounded-[10px] bg-rose-50 px-3 py-2 text-[13px] text-rose-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="min-w-0">
            <div className="font-semibold">HR asked for this again</div>
            <div className="whitespace-pre-line text-rose-800">{item.remarks}</div>
          </div>
        </div>
      )}

      {item.minFiles > 1 && (
        <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-[#eaf0f8]" aria-hidden="true">
          <div
            className="h-full rounded-full"
            style={{
              width: `${Math.min(100, Math.round((item.files.length / item.minFiles) * 100))}%`,
              background: item.files.length >= item.minFiles ? '#20b6ab' : '#3764e5',
            }}
          />
        </div>
      )}

      {item.files.length > 0 && (
        <ul className="mt-2.5 space-y-1.5">
          {item.files.map(file => (
            <li key={file.id} className={cn('flex min-w-0 items-center gap-2 rounded-[10px] border px-2.5 py-1.5', settledLook ? 'border-[#d5efe2] bg-[#f4fbf7]' : 'border-[#e4e9f1] bg-[#f8faff]')}>
              <FileText className="h-4 w-4 shrink-0 text-[#7d8ca3]" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px]">{file.fileName}</div>
                <div className="text-[11px]" style={{ color: MUTED }}>
                  {formatFileSize(file.fileSize)}
                  {shortDate(file.uploadedAt) ? ` · ${shortDate(file.uploadedAt)}` : ''}
                </div>
              </div>
              {item.canUpload && (
                <button
                  type="button"
                  onClick={() => void remove(file.id)}
                  disabled={busy !== null}
                  aria-label={`Remove ${file.fileName}`}
                  className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md px-2 text-xs text-[#a34444] transition-colors hover:bg-rose-50 disabled:opacity-50"
                >
                  {busy === file.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <X className="h-3.5 w-3.5" />}
                  <span className="hidden sm:inline">Remove</span>
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {item.canUpload && room > 0 && (
        <DropZone
          className="mt-[13px]"
          multiple={room > 1}
          accept={documentAcceptAttribute(view.allowedKinds)}
          busy={busy === 'upload'}
          disabled={busy !== null}
          label={
            item.files.length === 0
              ? multi
                ? `Choose ${item.minFiles > 1 ? `${item.minFiles} files` : 'files'} / take photos`
                : 'Choose file / take photo'
              : `Add ${room === 1 ? 'one more file' : 'more files'}`
          }
          hint={item.files.length === 0 ? 'or drag and drop here' : `${room} more allowed`}
          onFiles={files => void upload(files)}
        />
      )}
      {item.canUpload && room === 0 && item.files.length > 0 && (
        <p className="mt-2 text-xs" style={{ color: MUTED }}>
          {item.status === 'REUPLOAD_REQUIRED' || item.status === 'REJECTED'
            ? item.maxFiles === 1
              ? 'Remove the old file, then upload the new one.'
              : 'Remove the file HR asked about, then upload the new copy.'
            : item.maxFiles === 1
              ? 'File received. To send a different one, remove it first.'
              : `All ${item.maxFiles} files received. To replace one, remove it first.`}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-xs text-[#b42318]">
          {error}
        </p>
      )}
    </article>
  );
}

/* ── a document of the candidate's own ────────────────────────────────────────────────────────── */

function AddDocumentCard({ token, view, onChanged }: { token: string; view: DocumentPortalView; onChanged: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    setError('');
    const documentType = name.trim();
    if (!documentType) {
      setError('Name the document, for example “Driving licence”.');
      return;
    }
    if (!files.length) {
      setError('Choose the file to send.');
      return;
    }
    for (const file of files) {
      const problem = documentFileProblem({ name: file.name, type: file.type, size: file.size }, view);
      if (problem) {
        setError(`${file.name}: ${problem}`);
        return;
      }
    }
    setBusy(true);
    try {
      const form = new FormData();
      form.set('token', token);
      form.set('documentType', documentType);
      if (note.trim()) form.set('note', note.trim());
      for (const file of files) form.append('file', file, file.name);
      const response = await fetch('/api/hr/documents/upload', { method: 'POST', body: form });
      if (!response.ok) {
        setError(await readError(response, 'The document could not be sent. Please try again.'));
        return;
      }
      setName('');
      setNote('');
      setFiles([]);
      setOpen(false);
      await onChanged();
    } catch {
      setError('The document could not be sent. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-[#cbd7e9] bg-white px-4 py-4 text-sm font-semibold text-[#355fbd] transition-colors hover:border-[#4974df] hover:bg-[#f3f7ff]"
      >
        <Plus className="h-4 w-4" /> Add another document
        <span className="font-normal" style={{ color: MUTED }}>
          ({view.additionsLeft} left)
        </span>
      </button>
    );
  }

  return (
    <section className="space-y-3 rounded-2xl border border-[#c9d8f5] bg-white p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h4 className="text-sm font-semibold">Add another document</h4>
          <p className="text-xs" style={{ color: MUTED }}>
            Anything else you would like HR to have.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label="Close"
          className="flex h-8 w-8 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block min-w-0">
          <span className="mb-1 block text-xs font-medium text-[#304363]">Document name</span>
          <Input value={name} onChange={event => setName(event.target.value)} maxLength={80} placeholder="For example, Driving licence" />
        </label>
        <label className="block min-w-0">
          <span className="mb-1 block text-xs font-medium text-[#304363]">Note for HR (optional)</span>
          <Textarea rows={1} className="min-h-10" value={note} onChange={event => setNote(event.target.value)} maxLength={400} />
        </label>
      </div>
      {files.length > 0 && (
        <ul className="space-y-1.5">
          {files.map((file, index) => (
            <li key={`${file.name}-${index}`} className="flex min-w-0 items-center gap-2 rounded-[10px] border border-[#e4e9f1] bg-[#f8faff] px-2.5 py-1.5">
              <FileText className="h-4 w-4 shrink-0 text-[#7d8ca3]" />
              <span className="min-w-0 flex-1 truncate text-[13px]">{file.name}</span>
              <span className="shrink-0 text-[11px]" style={{ color: MUTED }}>
                {formatFileSize(file.size)}
              </span>
              <button
                type="button"
                onClick={() => setFiles(current => current.filter((_, position) => position !== index))}
                aria-label={`Remove ${file.name}`}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[#a34444] hover:bg-rose-50"
              >
                <X className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {files.length < 5 && (
        <DropZone
          multiple
          accept={documentAcceptAttribute(view.allowedKinds)}
          busy={false}
          disabled={busy}
          label={files.length ? 'Add more files' : 'Choose files / take photo'}
          hint="or drag and drop here"
          onFiles={picked => setFiles(current => [...current, ...picked].slice(0, 5))}
        />
      )}
      {error && (
        <p role="alert" className="text-xs text-[#b42318]">
          {error}
        </p>
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>
          Cancel
        </Button>
        <Button onClick={() => void submit()} disabled={busy} className="gap-2 bg-[#2758c7] hover:bg-[#1f4aa9]">
          {busy && <Loader2 className="h-4 w-4 animate-spin" />} Send document
        </Button>
      </div>
    </section>
  );
}

/* ── the upload area ──────────────────────────────────────────────────────────────────────────── */

function DropZone({
  multiple,
  accept,
  busy,
  disabled,
  label,
  hint,
  onFiles,
  className,
}: {
  multiple: boolean;
  accept: string;
  busy: boolean;
  disabled: boolean;
  label: string;
  hint: string;
  onFiles: (files: File[]) => void;
  className?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  const drop = (event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    setOver(false);
    if (disabled) return;
    const files = Array.from(event.dataTransfer.files || []);
    if (files.length) onFiles(multiple ? files : files.slice(0, 1));
  };

  return (
    <>
      <button
        type="button"
        disabled={disabled}
        onClick={() => input.current?.click()}
        onDragOver={event => {
          event.preventDefault();
          if (!disabled) setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
        className={cn(
          'block w-full min-w-0 rounded-[10px] border border-dashed px-1.5 py-3 text-center text-xs font-semibold text-[#355fbd] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#3464dd] disabled:cursor-not-allowed disabled:opacity-60',
          over ? 'border-[#4974df] bg-[#e7efff]' : 'border-[#cbd7e9] bg-[#f8faff] hover:border-[#4974df] hover:bg-[#e7efff]',
          className,
        )}
      >
        <span className="inline-flex max-w-full items-center justify-center gap-1.5">
          {busy ? <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" /> : <Plus className="h-3.5 w-3.5 shrink-0" />}
          <span className="truncate">{busy ? 'Uploading…' : label}</span>
        </span>
        {!busy && <small className="mt-0.5 block text-[11px] font-normal text-[#6b7ea3]">{hint}</small>}
      </button>
      <input
        ref={input}
        type="file"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        multiple={multiple}
        accept={accept}
        onChange={event => {
          const files = Array.from(event.target.files || []);
          event.target.value = '';
          if (files.length) onFiles(files);
        }}
      />
    </>
  );
}

/* ── small pieces ─────────────────────────────────────────────────────────────────────────────── */

function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('text-[11px] font-bold uppercase tracking-[1.7px]', className)}>{children}</div>;
}

function DateChip({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-[10px] border border-white bg-white/75 px-[11px] py-2 text-xs text-[#435675]">
      {icon}
      <span>{children}</span>
    </span>
  );
}

function ProgressRing({ percent }: { percent: number }) {
  return (
    <div
      className="grid h-[74px] w-[74px] shrink-0 place-items-center rounded-full"
      style={{ background: `conic-gradient(#3464dd ${percent}%, #eaf0f8 ${percent}%)` }}
      aria-hidden="true"
    >
      <span className="grid h-[59px] w-[59px] place-items-center rounded-full bg-white text-lg font-extrabold">{percent}%</span>
    </div>
  );
}

/**
 * The company card's picture, animated as in the user's "Candidate onboarding — animated" prototype:
 * transmission towers at dusk, the sun glowing, clouds drifting, birds crossing and energy running
 * along the lines. A button pauses it, and it stands still for anyone whose device asks for reduced
 * motion. Ids are prefixed per instance (`useId`), since SVG gradients and `<use>` refer to them.
 */
const ART_CSS = `
.sel-art-solar{transform-box:fill-box;transform-origin:center;animation:sel-art-solar 7s ease-in-out infinite}
.sel-art-clouds{animation:sel-art-clouds 22s linear infinite}
.sel-art-birds{animation:sel-art-birds 18s linear infinite}
.sel-art-energy{animation:sel-art-energy 4s linear infinite;filter:drop-shadow(0 0 3px #6effe7)}
.sel-art-nodes{animation:sel-art-nodes 3s ease-in-out infinite}
.sel-art-paused *{animation-play-state:paused!important}
@keyframes sel-art-solar{50%{opacity:.8;transform:translateY(-4px) scale(1.04)}}
@keyframes sel-art-clouds{from{transform:translateX(-65px)}to{transform:translateX(380px)}}
@keyframes sel-art-birds{from{transform:translate(-65px,14px)}to{transform:translate(330px,-10px)}}
@keyframes sel-art-energy{to{stroke-dashoffset:-300}}
@keyframes sel-art-nodes{50%{opacity:.35}}
@media (prefers-reduced-motion:reduce){.sel-art *{animation:none!important}.sel-art-toggle{display:none!important}}
`;

function AnimatedTowerArt() {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const [paused, setPaused] = useState(false);
  const ref = (name: string) => `${id}-${name}`;
  return (
    <div className={cn('sel-art relative h-full w-full overflow-hidden', paused && 'sel-art-paused')} style={{ background: '#173d72' }}>
      <style>{ART_CSS}</style>
      <svg
        viewBox="0 0 320 205"
        preserveAspectRatio="xMidYMid slice"
        className="block h-full w-full"
        role="img"
        aria-label="Animated transmission towers, moving clouds and flowing energy"
      >
        <defs>
          <linearGradient id={ref('sky')} x2=".8" y2="1">
            <stop stopColor="#10284e" />
            <stop offset=".55" stopColor="#185c88" />
            <stop offset="1" stopColor="#64a7ac" />
          </linearGradient>
          <radialGradient id={ref('sun')}>
            <stop stopColor="#fff8ca" />
            <stop offset=".75" stopColor="#ffd18b" />
            <stop offset="1" stopColor="#ffd18b" stopOpacity="0" />
          </radialGradient>
          <linearGradient id={ref('hill')} x2="1" y2="1">
            <stop stopColor="#256e85" />
            <stop offset="1" stopColor="#173b60" />
          </linearGradient>
          <g id={ref('tower')} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
            <path d="M-28 150 -10 72 -7 35 0 0 7 35 10 72 28 150 M-23 128H23L-16 98H16L-23 128 M-16 98 10 72H-10L16 98 M-10 72 7 35H-7L10 72 M-7 35 0 0 7 35 M-5 24 -28 34H28L5 24 M-8 50 -37 60H37L8 50 M-10 72 -43 82H43L10 72" />
            <path d="M-28 34v6m56-6v6m-65 20v6m74-6v6m-80 16v6m86-6v6" strokeWidth="2.5" />
          </g>
          <path id={ref('wireA')} d="M-30 62 Q30 105 74 57 Q141 122 218 104 Q273 146 350 111" />
          <path id={ref('wireB')} d="M-30 85 Q30 125 68 79 Q145 145 214 120 Q275 165 350 132" />
        </defs>
        <rect width="320" height="205" fill={`url(#${ref('sky')})`} />
        <g className="sel-art-solar">
          <circle cx="250" cy="43" r="52" fill={`url(#${ref('sun')})`} opacity=".6" />
          <circle cx="250" cy="43" r="28" fill="#ffe4a1" />
        </g>
        <g className="sel-art-clouds" fill="#d4eef2" opacity=".24">
          <path d="M-60 44h80q-2-10-17-10-5-15-21-8-14-9-25 6-15-1-17 12" />
          <path d="M100 24h68q-5-9-15-8-9-14-22-5-14-3-18 5-10-1-13 8" />
        </g>
        <path d="M0 144Q65 88 134 133T320 112V205H0" fill={`url(#${ref('hill')})`} />
        <path d="M0 174Q76 130 148 160T320 145V205H0" fill="#153e60" />
        <g fill="none" stroke="#bce6ed" strokeWidth="1.4" opacity=".7">
          <use href={`#${ref('wireA')}`} />
          <use href={`#${ref('wireB')}`} />
        </g>
        <g className="sel-art-energy" fill="none" stroke="#8cfff1" strokeWidth="3" strokeLinecap="round" strokeDasharray="5 145">
          <use href={`#${ref('wireA')}`} />
          <use href={`#${ref('wireB')}`} />
        </g>
        <use href={`#${ref('tower')}`} transform="translate(111 8) scale(1.03)" color="#e1f4f7" />
        <use href={`#${ref('tower')}`} transform="translate(246 79) scale(.65)" color="#c5e6ec" />
        <g className="sel-art-nodes" fill="#a8fff2">
          <circle cx="73" cy="70" r="2.6" />
          <circle cx="149" cy="70" r="2.6" />
          <circle cx="67" cy="92" r="2.6" />
          <circle cx="155" cy="92" r="2.6" />
        </g>
        <path d="M0 188Q90 164 170 186T320 167V205H0" fill="#102b51" />
        <g className="sel-art-birds" fill="none" stroke="#e4f6f7" strokeWidth="1.2" strokeLinecap="round">
          <path d="M15 25q4-4 8 0 4-4 8 0m9 9q4-3 7 0 4-3 7 0" />
        </g>
      </svg>
      <button
        type="button"
        onClick={() => setPaused(value => !value)}
        aria-pressed={paused}
        aria-label={paused ? 'Play illustration animation' : 'Pause illustration animation'}
        className="sel-art-toggle absolute bottom-2.5 right-2.5 grid h-[30px] w-[30px] place-items-center rounded-full border text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
        style={{ background: 'rgba(16,43,81,0.72)', borderColor: 'rgba(255,255,255,0.33)' }}
      >
        {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
      </button>
    </div>
  );
}

/** A document with a tick — the welcome banner's picture (from the prototype). */
function HeroArt({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 140 120" className={className} aria-hidden="true">
      <circle cx="73" cy="58" r="54" fill="#d7e3ff" />
      <rect x="40" y="15" width="72" height="88" rx="10" fill="#a8bafa" transform="rotate(12 76 59)" />
      <rect x="24" y="15" width="72" height="92" rx="10" fill="white" stroke="#b9c9ef" />
      <rect x="35" y="29" width="27" height="7" rx="3" fill="#7d9af0" />
      <path d="M37 49h43M37 60h32M37 71h43M37 82h25" stroke="#c9d7f2" strokeWidth="5" strokeLinecap="round" />
      <circle cx="100" cy="88" r="22" fill="#35b49d" />
      <path d="m90 88 7 7 13-15" fill="none" stroke="white" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
