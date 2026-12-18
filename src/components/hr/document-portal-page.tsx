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
 * out from the user's "SEL Candidate — Complete Skyline" design: a pinned header with the company's
 * logo, a welcome banner beside an animated transmission skyline, a three-step journey bar, the
 * document checklist, and a pinned right column with progress, "About" and help.
 *
 * Public and unauthenticated: the candidate has no login, so everything goes through
 * `/api/hr/documents/portal` and `/api/hr/documents/upload|files`, and the token in the address is the
 * only credential. Files are saved the moment they are picked; "Submit documents" only tells HR the
 * candidate has finished. The page speaks to a new joiner ("Welcome aboard", joining date, joining
 * formalities) only once `view.welcome` says so — by default from the appointment letter on; before
 * that it is a plain document request. Always light (`keep-light`): the candidate has no theme setting.
 */

type LinkState = 'invalid' | 'expired' | 'closed';
type Filter = 'all' | 'pending' | 'done';

const INK = '#193446';
const MUTED = '#647b89';
const TEAL = '#16777b';
const PAGE_BG = '#f4f7f9';

/** Icon tiles cycle through these (tile background, icon colour), as in the design. */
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

/** "SEL" from "Siddhartha Engineering Limited": the short name in "your first day at SEL". */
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
    <div className="keep-light min-h-screen text-[15px] leading-normal" style={{ background: PAGE_BG, color: INK }}>
      <PortalHeader company={company} welcome={view?.welcome === true} />
      {loading ? (
        <div className="mx-auto mt-10 flex max-w-md items-center justify-center gap-2 rounded-2xl border border-[#dfe8eb] bg-white px-4 py-14 text-sm text-slate-600">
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
  return (
    // Pinned: the company stays in view while the candidate scrolls the documents.
    <header className="sticky top-0 z-30 border-b border-[#e0e8eb] bg-white">
      <div className="flex h-16 w-full items-center justify-between gap-4 px-4 sm:h-[76px] sm:px-8">
        <div className="flex min-w-0 items-center gap-3 sm:gap-4">
          {!logoFailed ? (
            // The company's logo: Company Profile's upload, else the app's own. next/image would need
            // the upload's host allow-listed, and the logo is shown at one small size anyway.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={logo}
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
          People &amp; Culture / {welcome ? 'Onboarding portal' : 'Candidate portal'}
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
      {(company?.email || company?.phone) && (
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
  const shortCompany = initialsOf(company?.legalName || '');

  const required = view.items.filter(isRequired);
  const requiredDone = required.filter(item => !isOutstanding(item)).length;
  const requiredLeft = required.length - requiredDone;
  const anySent = view.items.some(item => item.files.length > 0);
  const percent = required.length ? Math.round((requiredDone / required.length) * 100) : anySent ? 100 : 0;
  const verified = required.filter(item => item.status === 'VERIFIED').length;
  const readyToSubmit = required.length ? requiredLeft === 0 : anySent;
  // The journey: uploading (1) until every required document is in, then HR verifying (2), then the last step (3).
  const step: 1 | 2 | 3 = requiredLeft > 0 || !anySent ? 1 : required.length && verified === required.length ? 3 : 2;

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
    <div className="w-full px-3.5 pb-2 sm:px-8">
      {/* Welcome banner beside the skyline */}
      <section className="mt-4 grid overflow-hidden rounded-3xl bg-[#e3eeef] sm:mt-7 md:min-h-[300px] md:grid-cols-[1.05fr_1fr]">
        <div className="px-6 py-6 sm:px-9 sm:py-9" style={{ background: 'linear-gradient(115deg,#e9f5f1,#f5efdf)' }}>
          <Eyebrow>{view.welcome ? view.texts.welcome : 'Documents requested'}</Eyebrow>
          <h1 className="my-3 text-[29px] font-bold leading-[1.12] tracking-[-1.2px] sm:text-[38px] xl:text-[43px]">
            {view.welcome ? 'Welcome aboard,' : 'Hello,'}
            <br />
            {view.firstName}.
          </h1>
          <p className="max-w-[460px] text-[#496373]">
            {view.welcome ? (
              <>
                We&apos;re excited to welcome you{view.designation ? <> as <strong className="text-[#193446]">{view.designation}</strong></> : null}. Let&apos;s get your
                documents ready for your first day at {shortCompany}.
              </>
            ) : (
              <>
                {companyName} HR has asked for the documents below{view.designation ? <> for the <strong className="text-[#193446]">{view.designation}</strong> position</> : null}.
                Please upload them here.
              </>
            )}
          </p>
          <div className="mt-6 flex flex-wrap gap-2">
            {view.welcome && view.joiningDate && (
              <DateChip icon={<CalendarDays className="h-3.5 w-3.5" />}>
                Joining · <b>{prettyDate(view.joiningDate)}</b>
              </DateChip>
            )}
            <DateChip icon={<Clock className="h-3.5 w-3.5" />}>
              {view.expiresAt ? (
                <>
                  Link expires · <b>{prettyDate(view.expiresAt)}</b>
                </>
              ) : (
                'Link open until HR closes it'
              )}
            </DateChip>
          </div>
          {view.message && <p className="mt-4 max-w-[560px] whitespace-pre-line rounded-[10px] bg-white/80 px-3.5 py-2.5 text-sm text-[#2c4a5c]">{view.message}</p>}
        </div>
        <div className="relative h-[180px] overflow-hidden bg-[#d5e9e5] md:h-auto">
          <SkylineArt caption={view.texts.headline} />
        </div>
      </section>

      <JourneyBar step={step} welcome={view.welcome} shortCompany={shortCompany} />

      <div className="flex flex-col gap-4 md:grid md:grid-cols-[minmax(0,1fr)_245px] md:items-start md:gap-6 lg:grid-cols-[minmax(0,1fr)_290px]">
        {/* Documents */}
        <section className="min-w-0" aria-label="Your document checklist">
          {/* The heading and its filter stay under the pinned header while the documents scroll. */}
          <div
            className="sticky top-16 z-20 -mx-1 mb-2 flex flex-wrap items-center justify-between gap-3 px-1 py-2.5 sm:top-[76px]"
            style={{ background: PAGE_BG }}
          >
            <div>
              <Eyebrow>Step 01 / Document collection</Eyebrow>
              <h2 className="text-xl font-bold tracking-[-0.6px] sm:text-[23px]">
                Your document checklist <small className="text-xs font-normal tracking-normal" style={{ color: MUTED }}>· {view.items.length}</small>
              </h2>
            </div>
            <div className="flex gap-[3px] rounded-[10px] bg-[#e7edef] p-1" role="group" aria-label="Filter documents">
              {(['all', 'pending', 'done'] as const).map(key => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={filter === key}
                  onClick={() => setFilter(key)}
                  className={cn(
                    'rounded-[7px] px-3 py-[7px] text-xs transition-colors',
                    filter === key ? 'bg-white font-bold text-[#146b72] shadow-sm' : 'text-[#587181] hover:text-[#146b72]',
                  )}
                >
                  {key === 'all' ? 'All' : key === 'pending' ? 'Pending' : 'Done'} <span className="opacity-70">{counts[key]}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="mb-3 flex items-start gap-2.5 rounded-[10px] bg-[#e8f2f7] px-[15px] py-3 text-xs text-[#526f7e]">
            <Info className="mt-px h-4 w-4 shrink-0" />
            <span>
              {kinds} · Maximum {view.maxFileMb} MB each. Choose clear, readable copies — on a phone you can take a photo. Each file is saved as soon as you choose it.
            </span>
          </div>
          {view.intro && <p className="mb-4 whitespace-pre-line text-sm leading-relaxed text-[#496373]">{view.intro}</p>}

          <div className="space-y-5">
            {groups.map(group => {
              const items = group.items.filter(shown);
              if (!items.length) return null;
              return (
                <section key={group.key} aria-label={group.title}>
                  {groups.length > 1 && (
                    <div className="mb-2 flex items-baseline justify-between gap-3 px-0.5">
                      <h3 className={cn('text-xs font-extrabold uppercase tracking-[1.5px]', group.key === 'priority' ? 'text-[#a96a13]' : 'text-[#587181]')}>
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
              <p className="rounded-[15px] border border-dashed border-[#c6d8df] bg-white px-4 py-8 text-center text-sm" style={{ color: MUTED }}>
                {filter === 'pending' ? 'Nothing pending — well done.' : filter === 'done' ? 'Nothing sent yet.' : 'HR has not listed any documents yet. Please check back later.'}
              </p>
            )}
            {view.allowAdditions && view.additionsLeft > 0 && filter !== 'done' && <AddDocumentCard token={token} view={view} onChanged={onChanged} />}
          </div>

          {/* Submit */}
          <section className="mt-[17px] flex flex-col items-stretch justify-between gap-3.5 rounded-[15px] border border-[#dfe8eb] bg-white p-[18px] sm:flex-row sm:items-center">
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
              className="inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-[9px] px-[18px] py-3 text-[13px] font-semibold transition-colors disabled:cursor-not-allowed"
              style={readyToSubmit && !submitting ? { background: TEAL, color: '#fff' } : { background: '#e2e9eb', color: '#617681' }}
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {submittedAt && readyToSubmit ? 'Tell HR again' : 'Submit documents'} <ArrowRight className="h-4 w-4" />
            </button>
          </section>
          {submitMessage && (
            <p role="status" className={cn('py-2.5 text-[13px]', submitMessage.error ? 'text-rose-700' : 'text-[#146b72]')}>
              {submitMessage.text}
            </p>
          )}
        </section>

        {/* Right column: progress first on a phone; "About" and help from a tablet up (pinned there). */}
        <aside className="order-first flex flex-col gap-[15px] md:sticky md:top-[94px] md:order-none md:max-h-[calc(100vh-110px)] md:overflow-y-auto md:pb-1">
          <ProgressPanel percent={percent} required={required.length} done={requiredDone} verified={verified} itemCount={view.items.length} />
          <AboutPanel company={company} headline={view.texts.about} className="hidden md:block" />
          <HelpPanel view={view} className="hidden md:block" />
        </aside>
      </div>

      {/* On a phone the company and help sit at the end, as in the design. */}
      <MobileCompany company={company} view={view} />

      <footer className="px-2 pb-7 pt-5 text-center text-xs" style={{ color: '#6c818c' }}>
        <p className="inline-flex items-start gap-1.5 text-left">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
          <span>Your documents go only to {companyName} HR. They are stored privately and used only for your hiring and joining.</span>
        </p>
        <p className="mt-1.5">
          {companyName} · {view.welcome ? 'Candidate onboarding' : 'Candidate documents'}
        </p>
      </footer>
    </div>
  );
}

/* ── journey, progress, about, help ───────────────────────────────────────────────────────────── */

function JourneyBar({ step, welcome, shortCompany }: { step: 1 | 2 | 3; welcome: boolean; shortCompany: string }) {
  // Joining is promised only to a candidate who has been appointed (see DocumentPortalView.welcome).
  const stages = [
    { title: 'Upload documents', detail: step > 1 ? 'Done' : 'Current step' },
    { title: 'HR verification', detail: step > 2 ? 'Done' : step === 2 ? 'In progress' : 'Review by HR' },
    welcome ? { title: 'Joining formalities', detail: `Welcome to ${shortCompany}` } : { title: 'HR gets back to you', detail: 'Next steps' },
  ];
  return (
    <nav aria-label={welcome ? 'Onboarding stages' : 'What happens next'} className="my-[18px] flex items-center gap-2 rounded-[17px] border border-[#dfe8eb] bg-white p-3 sm:mb-[26px] sm:gap-3.5 sm:px-6 sm:py-[19px]">
      {stages.map((stage, index) => {
        const number = index + 1;
        const done = number < step;
        const active = number === step;
        return (
          <div key={stage.title} className="contents">
            {index > 0 && <span className="hidden h-px flex-[0.3] bg-[#d8e4e7] sm:block" aria-hidden="true" />}
            <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5 sm:flex-row sm:items-center sm:gap-2.5" aria-current={active ? 'step' : undefined}>
              <b
                className="grid h-[35px] w-[35px] shrink-0 place-items-center rounded-full text-sm"
                style={active ? { background: '#167d82', color: '#fff' } : done ? { background: '#e0f5ed', color: '#13715c' } : { background: '#e9eef0', color: '#65808d' }}
              >
                {done ? <Check className="h-4 w-4" /> : `0${number}`}
              </b>
              <div className="min-w-0">
                <strong className={cn('block text-[11px] leading-tight sm:text-[13px]', active ? 'text-[#146b72]' : '')}>{stage.title}</strong>
                <small className="hidden text-xs sm:block" style={{ color: MUTED }}>
                  {stage.detail}
                </small>
              </div>
            </div>
          </div>
        );
      })}
    </nav>
  );
}

function ProgressPanel({ percent, required, done, verified, itemCount }: { percent: number; required: number; done: number; verified: number; itemCount: number }) {
  const line = required
    ? `${done} of ${required} required document${required === 1 ? '' : 's'} sent${verified ? ` · ${verified} verified by HR` : ''}`
    : itemCount
      ? 'Every document here is optional — send what you have.'
      : 'HR has not listed any documents yet.';
  return (
    <section className="flex items-center gap-[15px] rounded-2xl border border-[#dfe8eb] bg-white p-[15px] md:block md:p-5 md:text-center">
      <div
        className="grid h-[70px] w-[70px] shrink-0 place-items-center rounded-full md:mx-auto md:mb-3 md:h-[108px] md:w-[108px]"
        style={{ background: `conic-gradient(#147d83 ${percent}%, #e2eeed ${percent}%)` }}
        aria-hidden="true"
      >
        <span className="grid h-14 w-14 place-items-center rounded-full bg-white text-[19px] font-bold tracking-tight md:h-[87px] md:w-[87px] md:text-[27px]">{percent}%</span>
      </div>
      <div className="min-w-0 flex-1">
        <h3 className="text-[15px] font-bold">Your progress</h3>
        <p className="mt-1.5 text-xs" style={{ color: MUTED }} aria-live="polite">
          {line}
        </p>
        <div
          className="mt-[15px] h-[7px] overflow-hidden rounded-lg bg-[#e2eeed]"
          role="progressbar"
          aria-label="Required documents sent"
          aria-valuemin={0}
          aria-valuemax={required || 1}
          aria-valuenow={done}
        >
          <div className="h-full rounded-lg transition-all duration-300" style={{ width: `${percent}%`, background: '#147d83' }} />
        </div>
      </div>
    </section>
  );
}

function AboutPanel({ company, headline, className }: { company: CompanyProfile | null; headline: string; className?: string }) {
  const address = company ? formatCompanyAddress(company) : '';
  return (
    <section className={cn('rounded-2xl p-5 text-white', className)} style={{ background: '#203e50' }}>
      <Eyebrow className="text-[#a7dfd7]">About {initialsOf(company?.legalName || '') || 'us'}</Eyebrow>
      <h3 className="my-2.5 text-[21px] font-bold leading-tight">{headline}</h3>
      {company?.tagline && <p className="text-xs text-[#d4e4ea]">{company.tagline}</p>}
      {address && (
        <>
          <hr className="my-4 border-0 border-t" style={{ borderColor: 'rgba(255,255,255,0.14)' }} />
          <Eyebrow className="text-[#a7dfd7]">Head office</Eyebrow>
          <p className="mt-1.5 whitespace-pre-line text-xs text-[#d4e4ea]">{address}</p>
        </>
      )}
    </section>
  );
}

function ContactLinks({ view, tone }: { view: DocumentPortalView; tone: 'light' | 'dark' }) {
  const colour = tone === 'dark' ? '#a7dfd7' : TEAL;
  return (
    <div className="mt-3 space-y-1.5 text-xs">
      <p className="font-semibold" style={{ color: tone === 'dark' ? '#fff' : INK }}>
        {view.contact.name}
      </p>
      {view.contact.email && (
        <a href={`mailto:${view.contact.email}`} className="flex min-w-0 items-center gap-1.5 hover:underline" style={{ color: colour }}>
          <Mail className="h-3.5 w-3.5 shrink-0" /> <span className="truncate">{view.contact.email}</span>
        </a>
      )}
      {view.contact.phone && (
        <a href={`tel:${view.contact.phone.replace(/\s+/g, '')}`} className="flex items-center gap-1.5 hover:underline" style={{ color: colour }}>
          <Phone className="h-3.5 w-3.5 shrink-0" /> {view.contact.phone}
        </a>
      )}
    </div>
  );
}

function HelpPanel({ view, className }: { view: DocumentPortalView; className?: string }) {
  return (
    <section className={cn('rounded-2xl border border-[#dfe8eb] bg-white p-5', className)}>
      <h3 className="text-[15px] font-bold">Need a little help?</h3>
      <p className="mt-1.5 whitespace-pre-line text-xs" style={{ color: MUTED }}>
        {view.texts.support}
      </p>
      <ContactLinks view={view} tone="light" />
    </section>
  );
}

function MobileCompany({ company, view }: { company: CompanyProfile | null; view: DocumentPortalView }) {
  const address = company ? formatCompanyAddress(company, { singleLine: true }) : '';
  return (
    <section className="mt-4 rounded-[14px] p-[18px] text-[13px] text-white md:hidden" style={{ background: '#203e50' }}>
      <strong>{company?.legalName || 'HR'}</strong>
      {address && <p className="mt-1 text-[#d4e4ea]">{address}</p>}
      <p className="mt-2 whitespace-pre-line text-xs text-[#d4e4ea]">{view.texts.support}</p>
      <ContactLinks view={view} tone="dark" />
    </section>
  );
}

/* ── one document ─────────────────────────────────────────────────────────────────────────────── */

function statusChip(item: DocumentPortalItemView): { label: string; background: string; color: string } {
  switch (item.status) {
    case 'VERIFIED':
      return { label: '✓ Verified', background: '#e0f5ed', color: '#13715c' };
    case 'UPLOADED':
      return { label: '✓ Sent', background: '#e0f5ed', color: '#13715c' };
    case 'UNDER_VERIFICATION':
      return { label: 'Being checked', background: '#e4f0f7', color: '#2b6c8f' };
    case 'REJECTED':
    case 'REUPLOAD_REQUIRED':
      return { label: 'Upload again', background: '#fde8ea', color: '#a24b52' };
    case 'WAIVED':
      return { label: 'Not needed', background: '#f0f3f5', color: '#647782' };
    default:
      if (item.files.length > 0) return { label: `${item.files.length} of ${item.minFiles} sent`, background: '#fff4e0', color: '#a96a13' };
      return item.level === 'priority'
        ? { label: DOCUMENT_LEVEL_CANDIDATE_LABELS.priority, background: '#fff0d9', color: '#a96a13' }
        : { label: item.addedBy === 'candidate' ? 'Added by you' : DOCUMENT_LEVEL_CANDIDATE_LABELS[item.level], background: '#f0f3f5', color: '#647782' };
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
    <svg viewBox="0 0 24 24" className="h-[22px] w-[22px]" aria-hidden="true" {...common}>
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
  const sentLook = item.status === 'VERIFIED' || item.status === 'UPLOADED';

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
        'min-w-0 rounded-[15px] border bg-white p-4 shadow-[0_3px_10px_rgba(35,67,84,0.03)]',
        item.remarks ? 'border-rose-200' : sentLook ? 'border-[#83bfb1]' : item.level === 'priority' && outstanding ? 'border-[#f0d6a4]' : 'border-[#dfe8eb]',
      )}
    >
      <div className="flex items-center gap-2.5">
        <div className="grid h-[39px] w-[39px] shrink-0 place-items-center rounded-xl" style={{ background: colours[0], color: colours[1] }}>
          <DocIcon kind={iconKind(item.documentType)} />
        </div>
        <div className="min-w-0 flex-1">
          <h4 className="break-words text-sm font-semibold leading-[1.3]">{item.documentType}</h4>
          <small className="block text-[11px]" style={{ color: MUTED }}>
            {subline}
          </small>
        </div>
        <span className="ml-auto shrink-0 whitespace-nowrap rounded-md px-[7px] py-1 text-[10px] font-semibold" style={{ background: chip.background, color: chip.color }}>
          {chip.label}
        </span>
      </div>

      {(item.note || (item.dueDate && outstanding)) && (
        <div className="mt-2.5 space-y-1 text-xs text-[#526f7e]">
          {item.note && (
            <p className="flex items-start gap-1.5">
              <Info className="mt-px h-3.5 w-3.5 shrink-0 text-[#9ab0bb]" />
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
        <div className="mt-2.5 flex items-start gap-2 rounded-[10px] bg-[#fdecee] px-3 py-2 text-[13px] text-[#8a2f37]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="min-w-0">
            <div className="font-semibold">HR asked for this again</div>
            <div className="whitespace-pre-line">{item.remarks}</div>
          </div>
        </div>
      )}

      {item.minFiles > 1 && (
        <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-[#e2eeed]" aria-hidden="true">
          <div
            className="h-full rounded-full"
            style={{
              width: `${Math.min(100, Math.round((item.files.length / item.minFiles) * 100))}%`,
              background: item.files.length >= item.minFiles ? '#13715c' : '#147d83',
            }}
          />
        </div>
      )}

      {item.files.length > 0 && (
        <ul className="mt-2.5 space-y-1.5">
          {item.files.map(file => (
            <li key={file.id} className={cn('flex min-w-0 items-center gap-2 rounded-[10px] border px-2.5 py-1.5', sentLook ? 'border-[#cfe9df] bg-[#f3faf7]' : 'border-[#e0e8eb] bg-[#f7fafb]')}>
              <FileText className="h-4 w-4 shrink-0 text-[#7d929d]" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-medium text-[#176d76]">{file.fileName}</div>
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
                  className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md px-2 text-xs text-[#a24b52] transition-colors hover:bg-[#fdecee] disabled:opacity-50"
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
          className="mt-3.5"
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
        <p role="alert" className="mt-2 text-xs text-[#a24b52]">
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
        className="flex w-full items-center justify-center gap-2 rounded-[15px] border border-dashed border-[#c6d8df] bg-white px-4 py-4 text-sm font-semibold text-[#176d76] transition-colors hover:border-[#21888b] hover:bg-[#e4f3f2]"
      >
        <Plus className="h-4 w-4" /> Add another document
        <span className="font-normal" style={{ color: MUTED }}>
          ({view.additionsLeft} left)
        </span>
      </button>
    );
  }

  return (
    <section className="space-y-3 rounded-[15px] border border-[#a9d3cf] bg-white p-4">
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
          <span className="mb-1 block text-xs font-medium text-[#2c4a5c]">Document name</span>
          <Input value={name} onChange={event => setName(event.target.value)} maxLength={80} placeholder="For example, Driving licence" />
        </label>
        <label className="block min-w-0">
          <span className="mb-1 block text-xs font-medium text-[#2c4a5c]">Note for HR (optional)</span>
          <Textarea rows={1} className="min-h-10" value={note} onChange={event => setNote(event.target.value)} maxLength={400} />
        </label>
      </div>
      {files.length > 0 && (
        <ul className="space-y-1.5">
          {files.map((file, index) => (
            <li key={`${file.name}-${index}`} className="flex min-w-0 items-center gap-2 rounded-[10px] border border-[#e0e8eb] bg-[#f7fafb] px-2.5 py-1.5">
              <FileText className="h-4 w-4 shrink-0 text-[#7d929d]" />
              <span className="min-w-0 flex-1 truncate text-[13px]">{file.name}</span>
              <span className="shrink-0 text-[11px]" style={{ color: MUTED }}>
                {formatFileSize(file.size)}
              </span>
              <button
                type="button"
                onClick={() => setFiles(current => current.filter((_, position) => position !== index))}
                aria-label={`Remove ${file.name}`}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[#a24b52] hover:bg-[#fdecee]"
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
        <p role="alert" className="text-xs text-[#a24b52]">
          {error}
        </p>
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>
          Cancel
        </Button>
        <Button onClick={() => void submit()} disabled={busy} className="gap-2 bg-[#16777b] hover:bg-[#126367]">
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
          'flex min-h-[76px] w-full min-w-0 flex-col items-center justify-center gap-[3px] rounded-[10px] border border-dashed px-2 py-3.5 text-center transition-colors focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-[3px] focus-visible:outline-[#479ea8] disabled:cursor-not-allowed disabled:opacity-60',
          over ? 'border-[#21888b] bg-[#e4f3f2]' : 'border-[#c6d8df] bg-[#f7fafb] hover:border-[#21888b] hover:bg-[#e4f3f2]',
          className,
        )}
      >
        <span className="inline-flex max-w-full items-center justify-center gap-1.5 text-xs font-semibold text-[#176d76]">
          {busy ? <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" /> : <Plus className="h-3.5 w-3.5 shrink-0" />}
          <span className="truncate">{busy ? 'Uploading…' : label}</span>
        </span>
        {!busy && (
          <small className="block text-[11px]" style={{ color: MUTED }}>
            {hint}
          </small>
        )}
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
  return <div className={cn('text-[11px] font-extrabold uppercase tracking-[2px] text-[#16777b]', className)}>{children}</div>;
}

function DateChip({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-[9px] bg-white/80 px-[11px] py-2 text-xs text-[#2c4a5c]">
      {icon}
      <span>{children}</span>
    </span>
  );
}

/**
 * The welcome banner's picture, animated as in the user's "Complete Skyline" design: a dawn sky over
 * a city, transmission towers on the hills, the sun shining, clouds and birds drifting, and energy
 * running along the lines. A button pauses it, and it stands still for anyone whose device asks for
 * reduced motion. Ids are prefixed per instance (`useId`), since SVG gradients and `<use>` refer to them.
 */
const SKYLINE_CSS = `
.sel-sky-clouds{animation:sel-sky-drift 17s ease-in-out infinite alternate}
.sel-sky-sun{transform-origin:480px 86px;animation:sel-sky-shine 5s ease-in-out infinite alternate}
.sel-sky-energy{animation:sel-sky-flow 4s linear infinite}
.sel-sky-birds{animation:sel-sky-drift 12s ease-in-out infinite alternate}
.sel-sky-paused *{animation-play-state:paused!important}
@keyframes sel-sky-drift{to{transform:translateX(60px)}}
@keyframes sel-sky-shine{to{opacity:.7;transform:scale(1.1)}}
@keyframes sel-sky-flow{to{stroke-dashoffset:-330}}
@media (prefers-reduced-motion:reduce){.sel-sky *{animation:none!important}.sel-sky-toggle{display:none!important}}
`;

function SkylineArt({ caption }: { caption: string }) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const [paused, setPaused] = useState(false);
  const ref = (name: string) => `${id}-${name}`;
  return (
    <div className={cn('sel-sky absolute inset-0', paused && 'sel-sky-paused')}>
      <style>{SKYLINE_CSS}</style>
      <svg viewBox="0 0 650 300" preserveAspectRatio="xMidYMid slice" className="block h-full w-full" role="img" aria-label="Animated transmission skyline">
        <defs>
          <linearGradient id={ref('sky')} x2="0" y2="1">
            <stop stopColor="#f8d8bc" />
            <stop offset="1" stopColor="#d5e9e5" />
          </linearGradient>
          <linearGradient id={ref('hill')} x2="0" y2="1">
            <stop stopColor="#7fb5b2" />
            <stop offset="1" stopColor="#386c83" />
          </linearGradient>
          <g id={ref('tower')} fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinejoin="round">
            <path d="M-37 190 -12 78 0 0 12 78 37 190M-30 160H30L-22 125H22L-30 160M-22 125 12 78H-12L22 125M-12 78 7 42H-7L12 78M-7 42 0 0 7 42M-6 30 -34 42H34L6 30M-9 54 -45 68H45L9 54M-12 78 -52 92H52L12 78" />
          </g>
        </defs>
        <rect width="650" height="300" fill={`url(#${ref('sky')})`} />
        <g className="sel-sky-sun">
          <circle cx="480" cy="86" r="63" fill="#fff0c8" opacity=".45" />
          <circle cx="480" cy="86" r="42" fill="#fff2c7" />
        </g>
        <g className="sel-sky-clouds" fill="#fff" opacity=".65">
          <path d="M50 65q0-13 16-13q12-27 36-6q18-5 26 19Z" />
          <path d="M330 38q8-14 20-10q12-20 30-3q17-3 20 13Z" />
        </g>
        <path d="M0 175Q100 100 220 161T450 144T650 116V300H0Z" fill="#adbfce" />
        <g fill="#718fa9" opacity=".7">
          <rect x="15" y="145" width="35" height="115" rx="2" />
          <rect x="56" y="119" width="40" height="141" rx="2" />
          <rect x="101" y="155" width="24" height="105" rx="2" />
          <rect x="130" y="132" width="38" height="128" rx="2" />
          <rect x="174" y="165" width="45" height="95" rx="2" />
          <rect x="495" y="140" width="35" height="120" rx="2" />
          <rect x="536" y="120" width="35" height="140" rx="2" />
          <rect x="578" y="152" width="55" height="108" rx="2" />
        </g>
        <path d="M0 219Q160 175 320 216T650 183V300H0Z" fill={`url(#${ref('hill')})`} />
        <g color="#284c64">
          <use href={`#${ref('tower')}`} transform="translate(220 38)" />
          <use href={`#${ref('tower')}`} transform="translate(530 100) scale(.68)" />
        </g>
        <g fill="none" stroke="#335d72" strokeWidth="1.6">
          <path id={ref('wire1')} d="M0 70Q90 130 175 106Q350 210 495 146Q570 190 650 151" />
          <path id={ref('wire2')} d="M0 95Q90 155 168 130Q350 235 495 162Q570 207 650 170" />
        </g>
        <g className="sel-sky-energy" fill="none" stroke="#eaffc7" strokeWidth="3" strokeLinecap="round" strokeDasharray="5 160">
          <use href={`#${ref('wire1')}`} />
          <use href={`#${ref('wire2')}`} />
        </g>
        <path d="M0 257Q180 218 350 257T650 226V300H0Z" fill="#254b5f" />
        <g className="sel-sky-birds" fill="none" stroke="#496d7c" strokeWidth="2">
          <path d="M80 90q6-7 12 0q6-7 12 0m10-17q5-6 10 0q5-6 10 0" />
        </g>
      </svg>
      {caption && <span className="absolute bottom-[17px] left-[22px] right-16 text-[13px] font-semibold tracking-[0.3px] text-white drop-shadow-sm">{caption}</span>}
      <button
        type="button"
        onClick={() => setPaused(value => !value)}
        aria-pressed={paused}
        aria-label={paused ? 'Play illustration animation' : 'Pause illustration animation'}
        className="sel-sky-toggle absolute right-3.5 top-3.5 grid h-9 w-9 place-items-center rounded-full border border-white text-[#254b5f] focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-[3px] focus-visible:outline-[#479ea8]"
        style={{ background: 'rgba(255,255,255,0.6)' }}
      >
        {paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
      </button>
    </div>
  );
}
