'use client';

import { useId, useMemo, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Award,
  Briefcase,
  Building2,
  CalendarDays,
  CheckCircle2,
  Clock,
  FileText,
  GraduationCap,
  IndianRupee,
  ListChecks,
  Loader2,
  Mail,
  MapPin,
  Phone,
  Search,
  SearchX,
  ShieldCheck,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { validateApplicant, type CareersApplicantField, type CareersPublicCompany, type CareersVacancy } from '@/lib/hr-careers';
import { HR_RESUME_ACCEPT, formatResumeSize, resumeFileProblem } from '@/lib/hr-resume';
import { cn } from '@/lib/utils';

/**
 * The public careers pages (`/careers`, `/careers/<slug>`, src/lib/hr-careers.ts), in the look of
 * the candidate document page: a pinned header with the company's logo, a banner beside the
 * transmission skyline, white cards on a pale page. Always light (`keep-light`): visitors have no
 * theme setting. The server pages read the vacancies; these components only show them and send
 * the application to `POST /api/careers/apply`.
 *
 * Wording stays neutral: a candidate is applying, nothing more — no welcome, no joining talk.
 *
 * The privacy policy (`/privacy`, src/components/legal/privacy-policy.tsx) uses the same frame,
 * banner and cards under its own name in the header.
 */

const INK = '#193446';
const MUTED = '#647b89';
const TEAL = '#16777b';
const PAGE_BG = '#f4f7f9';
/** The app's own logo (public/logo.png), when Settings › Company Profile has none. */
const APP_LOGO = '/logo.png';

/** "23 Jan 2027", in India time on the server and in the browser alike (no hydration drift). */
function prettyDate(value: string | null | undefined): string {
  if (!value) return '';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00+05:30`) : new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
}

function initialsOf(name: string): string {
  const letters = name
    .split(/\s+/)
    .filter(word => /^[A-Za-z]/.test(word))
    .slice(0, 3)
    .map(word => word[0].toUpperCase())
    .join('');
  return letters || 'HR';
}

/* ── frame ───────────────────────────────────────────────────────────────────────────────────── */

export function CareersFrame({
  company,
  section = 'Careers',
  homeHref = '/careers',
  children,
}: {
  company: CareersPublicCompany;
  /** The page's name at the right of the header. */
  section?: string;
  /** Where the logo leads. */
  homeHref?: string;
  children: ReactNode;
}) {
  return (
    <div className="keep-light flex min-h-screen flex-col text-[15px] leading-normal" style={{ background: PAGE_BG, color: INK }}>
      <CareersHeader company={company} section={section} homeHref={homeHref} />
      <main className="w-full flex-1 px-3.5 pb-6 sm:px-8">{children}</main>
      <CareersFooter company={company} />
    </div>
  );
}

function CareersHeader({ company, section, homeHref }: { company: CareersPublicCompany; section: string; homeHref: string }) {
  const [logoFailed, setLogoFailed] = useState(false);
  const logo = company.logoUrl || APP_LOGO;
  return (
    <header className="sticky top-0 z-30 border-b border-[#e0e8eb] bg-white">
      <div className="flex h-16 w-full items-center justify-between gap-4 px-4 sm:h-[76px] sm:px-8">
        <Link href={homeHref} className="flex min-w-0 items-center gap-3 sm:gap-4">
          {!logoFailed ? (
            // Company Profile's logo, else the app's own; next/image would need the upload host allow-listed.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={logo}
              alt={`${company.name} logo`}
              onError={() => setLogoFailed(true)}
              className="h-10 w-auto max-w-[110px] shrink-0 object-contain sm:h-[58px] sm:max-w-[150px]"
            />
          ) : (
            <span className="shrink-0 rounded-[7px] border-2 px-2 text-xl font-black tracking-tight text-[#c5263e] sm:text-[25px]" aria-hidden="true">
              {initialsOf(company.name)}
            </span>
          )}
          <span className="min-w-0 border-l border-[#e0e8eb] pl-3 sm:pl-4">
            <strong className="block truncate text-xs sm:text-base">{company.name}</strong>
            {company.tagline && (
              <small className="block truncate text-[10px] sm:text-xs" style={{ color: MUTED }}>
                {company.tagline}
              </small>
            )}
          </span>
        </Link>
        <span className="hidden shrink-0 text-xs font-bold uppercase tracking-wide md:inline" style={{ color: '#176b70' }}>
          {section}
        </span>
      </div>
    </header>
  );
}

function CareersFooter({ company }: { company: CareersPublicCompany }) {
  return (
    <footer className="border-t border-[#e0e8eb] bg-white px-4 py-5 text-center text-xs sm:px-8" style={{ color: '#6c818c' }}>
      {(company.email || company.phone) && (
        <div className="mb-2 flex flex-col items-center justify-center gap-1.5 sm:flex-row sm:gap-5">
          {company.email && (
            <a href={`mailto:${company.email}`} className="inline-flex items-center gap-1.5 hover:underline" style={{ color: TEAL }}>
              <Mail className="h-3.5 w-3.5" /> {company.email}
            </a>
          )}
          {company.phone && (
            <a href={`tel:${company.phone.replace(/\s+/g, '')}`} className="inline-flex items-center gap-1.5 hover:underline" style={{ color: TEAL }}>
              <Phone className="h-3.5 w-3.5" /> {company.phone}
            </a>
          )}
        </div>
      )}
      <p>
        {company.name}
        {company.address ? ` · ${company.address}` : ''}
      </p>
    </footer>
  );
}

export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('text-[11px] font-extrabold uppercase tracking-[2px] text-[#16777b]', className)}>{children}</div>;
}

export function Chip({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 rounded-[9px] bg-white/80 px-[11px] py-2 text-xs text-[#2c4a5c]">
      {icon}
      <span className="min-w-0 truncate">{children}</span>
    </span>
  );
}

/* ── the careers page ────────────────────────────────────────────────────────────────────────── */

const ALL = '__all__';

export function CareersIndexView({
  title,
  intro,
  vacancies,
  src,
}: {
  title: string;
  intro: string;
  vacancies: CareersVacancy[];
  /** The channel the visitor came from, carried on to each vacancy so the application is filed under it. */
  src: string | null;
}) {
  const [query, setQuery] = useState('');
  const [location, setLocation] = useState(ALL);
  const [department, setDepartment] = useState(ALL);
  const locations = useMemo(() => Array.from(new Set(vacancies.map(row => row.location).filter((value): value is string => Boolean(value)))).sort(), [vacancies]);
  const departments = useMemo(
    () => Array.from(new Set(vacancies.map(row => row.department).filter((value): value is string => Boolean(value)))).sort(),
    [vacancies],
  );
  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return vacancies.filter(row => {
      if (location !== ALL && row.location !== location) return false;
      if (department !== ALL && row.department !== department) return false;
      if (!words.length) return true;
      const haystack = [row.title, row.designation, row.department, row.location, ...row.technicalSkills].join(' ').toLowerCase();
      return words.every(word => haystack.includes(word));
    });
  }, [vacancies, query, location, department]);
  const suffix = src ? `?src=${encodeURIComponent(src)}` : '';

  return (
    <>
      {/* The skyline covers the whole banner; the text sits on its faded side. */}
      <section className="relative isolate mt-4 overflow-hidden rounded-3xl bg-[#e3eeef] sm:mt-7 md:min-h-[260px]">
        <CareersSkyline />
        <div className="max-w-[720px] px-6 pb-[110px] pt-6 sm:px-9 sm:pt-9 md:pb-9">
          <Eyebrow>Careers</Eyebrow>
          <h1 className="my-3 text-[28px] font-bold leading-[1.12] tracking-[-1px] sm:text-[38px]">{title}</h1>
          {intro && <p className="max-w-[520px] whitespace-pre-line text-[#496373]">{intro}</p>}
          <div className="mt-5 flex flex-wrap gap-2">
            <Chip icon={<Briefcase className="h-3.5 w-3.5" />}>
              <b>{vacancies.length}</b> open position{vacancies.length === 1 ? '' : 's'}
            </Chip>
            {locations.length > 0 && (
              <Chip icon={<MapPin className="h-3.5 w-3.5" />}>
                {locations.length} location{locations.length === 1 ? '' : 's'}
              </Chip>
            )}
          </div>
        </div>
      </section>

      {vacancies.length > 0 && (
        // One line on a phone too: the search takes what the two pickers leave.
        <div className="mt-5 flex items-center gap-2" role="search">
          <label className="relative min-w-0 flex-1">
            <span className="sr-only">Search positions</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2" style={{ color: MUTED }} />
            <input
              type="search"
              value={query}
              onChange={event => setQuery(event.target.value)}
              placeholder="Search positions or skills"
              className="h-10 w-full rounded-[10px] border border-[#d7e2e6] bg-white pl-9 pr-3 text-sm outline-none focus:border-[#16777b] focus:ring-2 focus:ring-[#cfe6e5]"
            />
          </label>
          {locations.length > 1 && (
            <label className="w-[30%] max-w-[190px] shrink-0">
              <span className="sr-only">Location</span>
              <select
                value={location}
                onChange={event => setLocation(event.target.value)}
                className="h-10 w-full truncate rounded-[10px] border border-[#d7e2e6] bg-white px-2 text-sm outline-none focus:border-[#16777b]"
              >
                <option value={ALL}>All locations</option>
                {locations.map(value => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </label>
          )}
          {departments.length > 1 && (
            <label className="w-[30%] max-w-[190px] shrink-0">
              <span className="sr-only">Department</span>
              <select
                value={department}
                onChange={event => setDepartment(event.target.value)}
                className="h-10 w-full truncate rounded-[10px] border border-[#d7e2e6] bg-white px-2 text-sm outline-none focus:border-[#16777b]"
              >
                <option value={ALL}>All departments</option>
                {departments.map(value => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}

      <section className="mt-4" aria-label="Open positions">
        {vacancies.length === 0 ? (
          <EmptyBox icon={<Briefcase className="h-6 w-6" style={{ color: TEAL }} />} title="No open positions right now">
            Please check back later — new openings are posted here first.
          </EmptyBox>
        ) : shown.length === 0 ? (
          <EmptyBox icon={<SearchX className="h-6 w-6" style={{ color: TEAL }} />} title="No positions match">
            Try other words, or clear the filters.
          </EmptyBox>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {shown.map(vacancy => (
              <Link
                key={vacancy.slug}
                href={`/careers/${vacancy.slug}${suffix}`}
                className="group flex min-w-0 flex-col rounded-[15px] border border-[#dfe8eb] bg-white p-4 transition-shadow hover:shadow-md sm:p-5"
              >
                <span className="text-[11px] font-bold uppercase tracking-[1.5px]" style={{ color: MUTED }}>
                  {vacancy.department || 'Open position'}
                </span>
                <strong className="mt-1 text-[17px] leading-snug group-hover:underline">{vacancy.title}</strong>
                <span className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1.5 text-xs" style={{ color: '#3f5a6a' }}>
                  {vacancy.location && (
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="h-3.5 w-3.5 shrink-0" /> {vacancy.location}
                    </span>
                  )}
                  {vacancy.experience && (
                    <span className="inline-flex items-center gap-1">
                      <Briefcase className="h-3.5 w-3.5 shrink-0" /> {vacancy.experience}
                    </span>
                  )}
                  {vacancy.employmentType && (
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5 shrink-0" /> {vacancy.employmentType}
                    </span>
                  )}
                </span>
                {vacancy.summary && <span className="mt-2.5 line-clamp-2 text-[13px] text-[#526f7e]">{vacancy.summary}</span>}
                <span className="mt-auto flex items-center justify-between gap-2 pt-3.5 text-xs">
                  <span style={{ color: MUTED }}>{vacancy.closesOn ? `Apply by ${prettyDate(vacancy.closesOn)}` : `Posted ${prettyDate(vacancy.publishedAt)}`}</span>
                  <span className="inline-flex items-center gap-1 font-semibold" style={{ color: TEAL }}>
                    View and apply <ArrowRight className="h-3.5 w-3.5" />
                  </span>
                </span>
              </Link>
            ))}
          </div>
        )}
      </section>
    </>
  );
}

function EmptyBox({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="rounded-[20px] border border-[#dfe8eb] bg-white px-5 py-10 text-center sm:px-10">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#e4f3f2]">{icon}</div>
      <h2 className="mt-4 text-lg font-semibold">{title}</h2>
      <p className="mx-auto mt-1 max-w-md text-sm text-slate-600">{children}</p>
    </div>
  );
}

/* ── when the page cannot be read ────────────────────────────────────────────────────────────── */

export function CareersErrorView() {
  return (
    <div className="mx-auto max-w-2xl py-8">
      <EmptyBox icon={<AlertTriangle className="h-6 w-6" style={{ color: TEAL }} />} title="Something went wrong">
        The open positions could not be loaded just now. Please try again in a minute.
      </EmptyBox>
    </div>
  );
}

/* ── a vacancy that is closed or unknown ─────────────────────────────────────────────────────── */

export function CareersClosedView({ title }: { title: string | null }) {
  return (
    <div className="mx-auto max-w-2xl py-8">
      <EmptyBox icon={<Clock className="h-6 w-6" style={{ color: TEAL }} />} title="This position is no longer open">
        {title ? (
          <>
            Applications for <strong>{title}</strong> have closed. Thank you for your interest.
          </>
        ) : (
          'This vacancy has closed or the link is not complete. Thank you for your interest.'
        )}
        <span className="mt-5 block">
          <Link href="/careers" className="inline-flex items-center gap-1.5 rounded-[9px] px-4 py-2.5 text-[13px] font-semibold text-white" style={{ background: TEAL }}>
            See all open positions <ArrowRight className="h-4 w-4" />
          </Link>
        </span>
      </EmptyBox>
    </div>
  );
}

/* ── a vacancy ───────────────────────────────────────────────────────────────────────────────── */

export function CareersVacancyView({
  vacancy,
  form,
}: {
  vacancy: CareersVacancy;
  form: { slug: string; src: string | null; ref: string | null; consentText: string; requireResume: boolean; backHref: string };
}) {
  const skills = vacancy.technicalSkills;
  const requirements = [
    vacancy.qualification ? { icon: GraduationCap, label: 'Qualification', value: vacancy.qualification } : null,
    vacancy.experience ? { icon: Briefcase, label: 'Experience', value: vacancy.experience } : null,
    vacancy.industryExperience ? { icon: Building2, label: 'Industry experience', value: vacancy.industryExperience } : null,
    vacancy.certifications.length ? { icon: Award, label: 'Certifications', value: vacancy.certifications.join(', ') } : null,
  ].filter((row): row is { icon: typeof GraduationCap; label: string; value: string } => Boolean(row));

  return (
    <>
      <div className="pt-4">
        <Link href={form.backHref} className="inline-flex items-center gap-1.5 text-[13px] font-semibold hover:underline" style={{ color: TEAL }}>
          <ArrowLeft className="h-4 w-4" /> All open positions
        </Link>
      </div>

      <section className="relative isolate mt-3 overflow-hidden rounded-3xl bg-[#e3eeef] md:min-h-[240px]">
        <CareersSkyline />
        <div className="max-w-[720px] px-6 pb-[96px] pt-6 sm:px-9 sm:pt-8 md:pb-8">
          <Eyebrow>{vacancy.department ? `${vacancy.department} · Open position` : 'Open position'}</Eyebrow>
          <h1 className="my-3 text-[27px] font-bold leading-[1.12] tracking-[-1px] sm:text-[36px]">{vacancy.title}</h1>
          <div className="flex flex-wrap gap-2">
            {vacancy.location && <Chip icon={<MapPin className="h-3.5 w-3.5" />}>{vacancy.location}</Chip>}
            {vacancy.experience && <Chip icon={<Briefcase className="h-3.5 w-3.5" />}>{vacancy.experience}</Chip>}
            {vacancy.employmentType && <Chip icon={<Clock className="h-3.5 w-3.5" />}>{vacancy.employmentType}</Chip>}
            {vacancy.openings && vacancy.openings > 1 ? <Chip icon={<Users className="h-3.5 w-3.5" />}>{vacancy.openings} openings</Chip> : null}
            {vacancy.ctcRangeText && <Chip icon={<IndianRupee className="h-3.5 w-3.5" />}>{vacancy.ctcRangeText}</Chip>}
            <Chip icon={<CalendarDays className="h-3.5 w-3.5" />}>
              {vacancy.closesOn ? (
                <>
                  Apply by <b>{prettyDate(vacancy.closesOn)}</b>
                </>
              ) : (
                <>Posted {prettyDate(vacancy.publishedAt)}</>
              )}
            </Chip>
          </div>
          <a
            href="#apply"
            className="mt-5 inline-flex items-center gap-2 rounded-[9px] px-[18px] py-3 text-[13px] font-semibold text-white md:hidden"
            style={{ background: TEAL }}
          >
            Apply now <ArrowRight className="h-4 w-4" />
          </a>
        </div>
      </section>

      <div className="mt-5 flex flex-col gap-4 md:grid md:grid-cols-[minmax(0,1fr)_360px] md:items-start md:gap-6 lg:grid-cols-[minmax(0,1fr)_400px]">
        <article className="min-w-0 space-y-4">
          {vacancy.summary && (
            <DetailCard title="About the role">
              <p className="whitespace-pre-line text-[14px] leading-relaxed text-[#2f4a5a]">{vacancy.summary}</p>
            </DetailCard>
          )}
          {vacancy.responsibilities.length > 0 && (
            <DetailCard title="What you will do">
              <BulletList items={vacancy.responsibilities} />
            </DetailCard>
          )}
          {(requirements.length > 0 || vacancy.otherRequirements.length > 0) && (
            <DetailCard title="What we are looking for">
              {requirements.length > 0 && (
                <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {requirements.map(row => (
                    <div key={row.label} className="flex min-w-0 items-start gap-2.5 rounded-[11px] bg-[#f3f8f9] px-3 py-2.5">
                      <row.icon className="mt-0.5 h-4 w-4 shrink-0" style={{ color: TEAL }} />
                      <div className="min-w-0">
                        <dt className="text-[11px] font-bold uppercase tracking-[1px]" style={{ color: MUTED }}>
                          {row.label}
                        </dt>
                        <dd className="text-[13px] text-[#2f4a5a]">{row.value}</dd>
                      </div>
                    </div>
                  ))}
                </dl>
              )}
              {vacancy.otherRequirements.length > 0 && (
                <div className={cn(requirements.length > 0 && 'mt-3')}>
                  <BulletList items={vacancy.otherRequirements} />
                </div>
              )}
            </DetailCard>
          )}
          {(skills.length > 0 || vacancy.preferredSkills.length > 0 || vacancy.behaviouralSkills.length > 0) && (
            <DetailCard title="Skills">
              {skills.length > 0 && <SkillChips label="Technical skills" items={skills} strong />}
              {vacancy.preferredSkills.length > 0 && <SkillChips label="Good to have" items={vacancy.preferredSkills} />}
              {vacancy.behaviouralSkills.length > 0 && <SkillChips label="Working style" items={vacancy.behaviouralSkills} />}
            </DetailCard>
          )}
          {(vacancy.reportingTo || vacancy.travel) && (
            <DetailCard title="More about the position">
              <dl className="grid grid-cols-1 gap-2 text-[13px] sm:grid-cols-2">
                {vacancy.reportingTo && (
                  <div>
                    <dt className="text-[11px] font-bold uppercase tracking-[1px]" style={{ color: MUTED }}>
                      Reporting to
                    </dt>
                    <dd>{vacancy.reportingTo}</dd>
                  </div>
                )}
                {vacancy.travel && (
                  <div>
                    <dt className="text-[11px] font-bold uppercase tracking-[1px]" style={{ color: MUTED }}>
                      Travel
                    </dt>
                    <dd>{vacancy.travel}</dd>
                  </div>
                )}
              </dl>
            </DetailCard>
          )}
          {vacancy.aboutCompany && (
            <section className="rounded-2xl p-5 text-white" style={{ background: '#203e50' }}>
              <Eyebrow className="text-[#a7dfd7]">About us</Eyebrow>
              <p className="mt-2 whitespace-pre-line text-[13px] leading-relaxed text-[#d4e4ea]">{vacancy.aboutCompany}</p>
            </section>
          )}
        </article>

        <aside id="apply" className="min-w-0 scroll-mt-20 md:sticky md:top-[94px]">
          <ApplyForm vacancy={vacancy} form={form} />
        </aside>
      </div>
    </>
  );
}

export function DetailCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-[15px] border border-[#dfe8eb] bg-white p-4 sm:p-5">
      <h2 className="mb-3 text-[16px] font-bold tracking-[-0.3px]">{title}</h2>
      {children}
    </section>
  );
}

export function BulletList({ items }: { items: string[] }) {
  return (
    <ul className="space-y-2 text-[14px] text-[#2f4a5a]">
      {items.map(item => (
        <li key={item} className="flex gap-2.5">
          <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: TEAL }} aria-hidden="true" />
          <span className="min-w-0">{item}</span>
        </li>
      ))}
    </ul>
  );
}

function SkillChips({ label, items, strong = false }: { label: string; items: string[]; strong?: boolean }) {
  return (
    <div className="mb-3 last:mb-0">
      <p className="mb-1.5 text-[11px] font-bold uppercase tracking-[1px]" style={{ color: MUTED }}>
        {label}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {items.map(item => (
          <span
            key={item}
            className={cn('rounded-full px-2.5 py-1 text-xs', strong ? 'bg-[#e0f2f0] font-medium text-[#135f63]' : 'bg-[#eef2f4] text-[#3f5a6a]')}
          >
            {item}
          </span>
        ))}
      </div>
    </div>
  );
}

/* ── the application form ────────────────────────────────────────────────────────────────────── */

type FieldErrors = Partial<Record<CareersApplicantField | 'resume', string>>;

type Outcome = { kind: 'done'; firstName: string; applicationNumber: string | null } | { kind: 'duplicate'; message: string } | { kind: 'closed'; message: string };

const EMPTY = {
  name: '',
  email: '',
  mobile: '',
  currentLocation: '',
  totalExperienceYears: '',
  noticePeriodDays: '',
  currentCompany: '',
  currentDesignation: '',
};

function ApplyForm({
  vacancy,
  form,
}: {
  vacancy: CareersVacancy;
  form: { slug: string; src: string | null; ref: string | null; consentText: string; requireResume: boolean };
}) {
  const id = useId();
  const [values, setValues] = useState(EMPTY);
  const [consent, setConsent] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [message, setMessage] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const honeypot = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const consentText = form.consentText.trim();

  const set = (key: keyof typeof EMPTY) => (event: ChangeEvent<HTMLInputElement>) => {
    const value = event.target.value;
    setValues(prev => ({ ...prev, [key]: value }));
    if (errors[key]) setErrors(prev => ({ ...prev, [key]: undefined }));
  };

  const pickFile = (picked: File | null) => {
    setFile(picked);
    setErrors(prev => ({ ...prev, resume: picked ? resumeFileProblem(picked) || undefined : undefined }));
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (sending) return;
    const { errors: found } = validateApplicant({ ...values, consent }, { consentRequired: Boolean(consentText) });
    const next: FieldErrors = { ...found };
    if (file) {
      const problem = resumeFileProblem(file);
      if (problem) next.resume = problem;
    } else if (form.requireResume) next.resume = 'Attach your resume (PDF or Word, up to 5 MB).';
    setErrors(next);
    if (Object.values(next).some(Boolean)) {
      setMessage('Please check the highlighted fields.');
      return;
    }

    const body = new FormData();
    body.set('slug', form.slug);
    if (form.src) body.set('src', form.src);
    if (form.ref) body.set('ref', form.ref);
    for (const [key, value] of Object.entries(values)) body.set(key, value);
    if (consent) body.set('consent', 'on');
    if (file) body.set('resume', file);
    body.set('website', honeypot.current?.value || '');

    setSending(true);
    setMessage(null);
    try {
      const response = await fetch('/api/careers/apply', { method: 'POST', body });
      const data = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        fields?: FieldErrors;
        applicationNumber?: string | null;
        firstName?: string;
        duplicate?: boolean;
        closed?: boolean;
      };
      if (response.ok && data.ok) {
        setOutcome({ kind: 'done', firstName: data.firstName || values.name.split(' ')[0], applicationNumber: data.applicationNumber || null });
      } else if (data.duplicate) {
        setOutcome({ kind: 'duplicate', message: data.error || 'We already have your application for this position.' });
      } else if (data.closed) {
        setOutcome({ kind: 'closed', message: data.error || 'This position is no longer open for applications.' });
      } else {
        if (data.fields) setErrors(data.fields);
        setMessage(data.error || 'Your application could not be sent. Please try again.');
      }
    } catch {
      setMessage('We could not reach the server. Check your connection and try again.');
    } finally {
      setSending(false);
    }
  };

  if (outcome) {
    const done = outcome.kind === 'done';
    return (
      <section className="rounded-[18px] border border-[#dfe8eb] bg-white px-5 py-8 text-center" role="status">
        <div className={cn('mx-auto flex h-12 w-12 items-center justify-center rounded-full', done ? 'bg-[#e0f5ed]' : 'bg-[#fff4e0]')}>
          {done ? <CheckCircle2 className="h-6 w-6 text-[#13715c]" /> : <AlertTriangle className="h-6 w-6 text-[#a96a13]" />}
        </div>
        {done ? (
          <>
            <h2 className="mt-4 text-lg font-semibold">Thank you, {outcome.firstName}.</h2>
            <p className="mx-auto mt-1.5 max-w-sm text-sm text-slate-600">
              Your application for <strong>{vacancy.title}</strong> has been received. HR will review it and contact you if your profile matches the role.
            </p>
            {outcome.applicationNumber && (
              <p className="mt-3 text-xs" style={{ color: MUTED }}>
                Your reference: <b className="text-[#193446]">{outcome.applicationNumber}</b>
              </p>
            )}
          </>
        ) : (
          <>
            <h2 className="mt-4 text-lg font-semibold">{outcome.kind === 'duplicate' ? 'Already received' : 'Applications have closed'}</h2>
            <p className="mx-auto mt-1.5 max-w-sm text-sm text-slate-600">{outcome.message}</p>
          </>
        )}
        <Link href="/careers" className="mt-5 inline-flex items-center gap-1.5 text-[13px] font-semibold hover:underline" style={{ color: TEAL }}>
          See other open positions <ArrowRight className="h-4 w-4" />
        </Link>
      </section>
    );
  }

  const field = (key: keyof typeof EMPTY, label: string, options: { required?: boolean; type?: string; inputMode?: 'numeric' | 'decimal' | 'tel' | 'email'; autoComplete?: string; placeholder?: string } = {}) => (
    <div className="min-w-0">
      <label htmlFor={`${id}-${key}`} className="mb-1 block text-xs font-semibold text-[#2c4a5c]">
        {label}
        {options.required ? <span className="text-rose-600"> *</span> : <span className="font-normal" style={{ color: MUTED }}> (optional)</span>}
      </label>
      <input
        id={`${id}-${key}`}
        name={key}
        type={options.type || 'text'}
        inputMode={options.inputMode}
        autoComplete={options.autoComplete}
        placeholder={options.placeholder}
        value={values[key]}
        onChange={set(key)}
        aria-invalid={Boolean(errors[key])}
        aria-describedby={errors[key] ? `${id}-${key}-error` : undefined}
        className={cn(
          'h-10 w-full rounded-[9px] border bg-[#fafcfd] px-3 text-sm outline-none focus:ring-2',
          errors[key] ? 'border-rose-400 focus:ring-rose-200' : 'border-[#d7e2e6] focus:border-[#16777b] focus:ring-[#cfe6e5]',
        )}
      />
      {errors[key] && (
        <p id={`${id}-${key}-error`} className="mt-1 text-xs text-rose-700">
          {errors[key]}
        </p>
      )}
    </div>
  );

  return (
    <form onSubmit={submit} noValidate className="rounded-[18px] border border-[#dfe8eb] bg-white p-4 sm:p-5" aria-labelledby={`${id}-title`}>
      <Eyebrow>Apply online</Eyebrow>
      <h2 id={`${id}-title`} className="mt-1 text-[19px] font-bold tracking-[-0.4px]">
        Apply for this position
      </h2>
      <p className="mt-1 text-xs" style={{ color: MUTED }}>
        It takes about two minutes.
      </p>

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-1 lg:grid-cols-2">
        <div className="sm:col-span-2 md:col-span-1 lg:col-span-2">{field('name', 'Full name', { required: true, autoComplete: 'name' })}</div>
        {field('email', 'Email', { required: true, type: 'email', inputMode: 'email', autoComplete: 'email' })}
        {field('mobile', 'Mobile number', { required: true, type: 'tel', inputMode: 'tel', autoComplete: 'tel', placeholder: '10-digit mobile' })}
        {field('currentLocation', 'Current location', { required: true, autoComplete: 'address-level2', placeholder: 'Town or city' })}
        {field('totalExperienceYears', 'Total experience (years)', { required: true, inputMode: 'decimal', placeholder: '0 if a fresher' })}
        {field('currentCompany', 'Current company', { autoComplete: 'organization' })}
        {field('currentDesignation', 'Current designation', { autoComplete: 'organization-title' })}
        {field('noticePeriodDays', 'Notice period (days)', { inputMode: 'numeric', placeholder: '0 if you can start now' })}
      </div>

      {/* Resume */}
      <div className="mt-3">
        <p className="mb-1 text-xs font-semibold text-[#2c4a5c]">
          Resume
          {form.requireResume ? <span className="text-rose-600"> *</span> : <span className="font-normal" style={{ color: MUTED }}> (optional)</span>}
        </p>
        {file ? (
          <div className={cn('flex items-center gap-2.5 rounded-[10px] border px-3 py-2.5', errors.resume ? 'border-rose-400 bg-rose-50' : 'border-[#cfe3e2] bg-[#f1f8f7]')}>
            <FileText className="h-5 w-5 shrink-0" style={{ color: TEAL }} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-medium">{file.name}</span>
              <span className="block text-[11px]" style={{ color: MUTED }}>
                {formatResumeSize(file.size)}
              </span>
            </span>
            <button
              type="button"
              onClick={() => {
                pickFile(null);
                if (fileInput.current) fileInput.current.value = '';
              }}
              className="rounded-md p-1 text-slate-500 hover:bg-white hover:text-slate-800"
              aria-label="Remove the resume"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <label
            htmlFor={`${id}-resume`}
            className={cn(
              'flex cursor-pointer items-center gap-3 rounded-[10px] border border-dashed px-3 py-3 transition-colors hover:bg-[#f1f8f7]',
              errors.resume ? 'border-rose-400 bg-rose-50' : 'border-[#b9d3d6] bg-[#fafcfd]',
            )}
          >
            <Upload className="h-5 w-5 shrink-0" style={{ color: TEAL }} />
            <span className="min-w-0">
              <span className="block text-[13px] font-semibold" style={{ color: TEAL }}>
                Choose your resume
              </span>
              <span className="block text-[11px]" style={{ color: MUTED }}>
                PDF or Word · up to 5 MB
              </span>
            </span>
          </label>
        )}
        <input
          ref={fileInput}
          id={`${id}-resume`}
          type="file"
          accept={HR_RESUME_ACCEPT}
          className="sr-only"
          onChange={event => pickFile(event.target.files?.[0] ?? null)}
        />
        {errors.resume && <p className="mt-1 text-xs text-rose-700">{errors.resume}</p>}
      </div>

      {/* A field people never see: bots fill it, and the server then quietly ignores the form. */}
      <div aria-hidden="true" className="absolute -left-[9999px] top-auto h-px w-px overflow-hidden">
        <label htmlFor={`${id}-website`}>Website</label>
        <input ref={honeypot} id={`${id}-website`} name="website" type="text" tabIndex={-1} autoComplete="off" defaultValue="" />
      </div>

      {consentText && (
        <div className="mt-3">
          <label className="flex cursor-pointer items-start gap-2.5 text-xs text-[#3f5a6a]">
            <input
              type="checkbox"
              checked={consent}
              onChange={event => {
                setConsent(event.target.checked);
                if (errors.consent) setErrors(prev => ({ ...prev, consent: undefined }));
              }}
              className="mt-0.5 h-4 w-4 shrink-0 accent-[#16777b]"
            />
            <span>{consentText}</span>
          </label>
          {errors.consent && <p className="mt-1 text-xs text-rose-700">{errors.consent}</p>}
        </div>
      )}

      {message && (
        <p role="alert" className="mt-3 rounded-[9px] bg-rose-50 px-3 py-2 text-xs text-rose-800">
          {message}
        </p>
      )}

      <button
        type="submit"
        disabled={sending}
        className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-[9px] px-[18px] py-3 text-[14px] font-semibold text-white transition-opacity disabled:opacity-60"
        style={{ background: TEAL }}
      >
        {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <ListChecks className="h-4 w-4" />}
        {sending ? 'Sending…' : 'Submit application'}
      </button>
      <p className="mt-3 flex items-start gap-1.5 text-[11px]" style={{ color: MUTED }}>
        <ShieldCheck className="mt-px h-3.5 w-3.5 shrink-0 text-emerald-600" />
        Your details go only to our HR team and are used to consider your application.
      </p>
    </form>
  );
}

/* ── the banner's picture ────────────────────────────────────────────────────────────────────── */

/**
 * The transmission skyline of the candidate pages, across the whole banner: a dawn sky, city blocks,
 * three towers on the hills with the lines running edge to edge, energy along the lines. Drawn wide
 * (1600 × 300, the top 100 open sky so very wide banners lose only sky) and scaled to cover the banner
 * at any width (`slice`, anchored bottom-centre). The heading's side fades back to the banner's own
 * colour so the text stays readable: left to right from a tablet up, top to bottom on a phone.
 * Still for anyone whose device asks for reduced motion; ids prefixed per instance. Render it as the
 * first child of a `relative isolate overflow-hidden` banner.
 */
const SKYLINE_CSS = `
.sel-cr-clouds{animation:sel-cr-drift 17s ease-in-out infinite alternate}
.sel-cr-sun{transform-origin:1350px 104px;animation:sel-cr-shine 5s ease-in-out infinite alternate}
.sel-cr-energy{animation:sel-cr-flow 4s linear infinite}
@keyframes sel-cr-drift{to{transform:translateX(60px)}}
@keyframes sel-cr-shine{to{opacity:.7;transform:scale(1.1)}}
@keyframes sel-cr-flow{to{stroke-dashoffset:-330}}
@media (prefers-reduced-motion:reduce){.sel-cr *{animation:none!important}}
`;

/** The lines, edge to edge, broken only where they meet a tower's cross-arms. */
const CR_WIRE_HIGH = 'M0 118Q420 214 794 154M866 154Q1010 214 1152 170M1208 170Q1330 222 1448 183M1492 183Q1552 202 1600 176';
const CR_WIRE_LOW = 'M0 150Q410 244 788 174M872 174Q1015 240 1148 185M1212 185Q1330 240 1445 194M1495 194Q1552 214 1600 196';

export function CareersSkyline() {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const ref = (name: string) => `${id}-${name}`;
  return (
    <div className="sel-cr pointer-events-none absolute inset-0 -z-10">
      <style>{SKYLINE_CSS}</style>
      <svg viewBox="0 0 1600 300" preserveAspectRatio="xMidYMax slice" className="block h-full w-full" role="img" aria-label="Transmission towers over a city at dawn">
        <defs>
          <linearGradient id={ref('sky')} x2="0" y2="1">
            <stop stopColor="#f8d8bc" />
            <stop offset="1" stopColor="#d5e9e5" />
          </linearGradient>
          <linearGradient id={ref('hill')} x2="0" y2="1">
            <stop stopColor="#7fb5b2" />
            <stop offset="1" stopColor="#386c83" />
          </linearGradient>
          <g id={ref('tower')} fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinejoin="round">
            <path d="M-37 190 -12 78 0 0 12 78 37 190M-30 160H30L-22 125H22L-30 160M-22 125 12 78H-12L22 125M-12 78 7 42H-7L12 78M-7 42 0 0 7 42M-6 30 -34 42H34L6 30M-9 54 -45 68H45L9 54M-12 78 -52 92H52L12 78" />
          </g>
        </defs>
        <rect width="1600" height="300" fill={`url(#${ref('sky')})`} />
        <g className="sel-cr-sun">
          <circle cx="1350" cy="104" r="63" fill="#fff0c8" opacity=".45" />
          <circle cx="1350" cy="104" r="42" fill="#fff2c7" />
        </g>
        <g className="sel-cr-clouds" fill="#fff" opacity=".65">
          <path d="M300 118q0-13 16-13q12-27 36-6q18-5 26 19Z" />
          <path d="M700 104q8-14 20-10q12-20 30-3q17-3 20 13Z" />
          <path d="M1080 122q0-12 15-12q11-24 33-5q16-4 23 17Z" />
        </g>
        <path d="M0 204Q220 150 450 190T900 176T1350 158T1600 148V300H0Z" fill="#adbfce" />
        <g fill="#718fa9" opacity=".7">
          <rect x="110" y="168" width="34" height="100" rx="2" />
          <rect x="150" y="146" width="40" height="122" rx="2" />
          <rect x="196" y="176" width="26" height="92" rx="2" />
          <rect x="520" y="162" width="36" height="106" rx="2" />
          <rect x="562" y="140" width="42" height="128" rx="2" />
          <rect x="610" y="170" width="30" height="98" rx="2" />
          <rect x="980" y="150" width="36" height="118" rx="2" />
          <rect x="1022" y="134" width="40" height="134" rx="2" />
          <rect x="1068" y="160" width="52" height="108" rx="2" />
          <rect x="1290" y="150" width="34" height="118" rx="2" />
          <rect x="1330" y="166" width="48" height="102" rx="2" />
          <rect x="1540" y="156" width="40" height="112" rx="2" />
        </g>
        <path d="M0 238Q260 202 520 232T1050 220T1600 206V300H0Z" fill={`url(#${ref('hill')})`} />
        <g color="#284c64">
          <use href={`#${ref('tower')}`} transform="translate(830 100) scale(.8)" />
          <use href={`#${ref('tower')}`} transform="translate(1180 128) scale(.62)" />
          <use href={`#${ref('tower')}`} transform="translate(1470 150) scale(.48)" />
        </g>
        <g fill="none" stroke="#335d72" strokeWidth="1.6">
          <path d={CR_WIRE_HIGH} />
          <path d={CR_WIRE_LOW} />
        </g>
        <g className="sel-cr-energy" fill="none" stroke="#eaffc7" strokeWidth="3" strokeLinecap="round" strokeDasharray="5 160">
          <path d={CR_WIRE_HIGH} />
          <path d={CR_WIRE_LOW} />
        </g>
        <path d="M0 276Q320 246 650 272T1300 260T1600 252V300H0Z" fill="#254b5f" />
      </svg>
      {/* The heading's side fades back to the banner's own colour, so the text reads cleanly. */}
      <div
        className="absolute inset-0 md:hidden"
        aria-hidden="true"
        style={{ background: 'linear-gradient(180deg,rgba(236,245,241,.95) 0%,rgba(238,244,238,.86) 58%,rgba(240,243,235,0) 100%)' }}
      />
      <div
        className="absolute inset-0 hidden md:block"
        aria-hidden="true"
        style={{ background: 'linear-gradient(90deg,rgba(234,245,241,.97) 0%,rgba(238,245,239,.9) 32%,rgba(242,243,234,.45) 50%,rgba(242,243,234,0) 64%)' }}
      />
    </div>
  );
}
