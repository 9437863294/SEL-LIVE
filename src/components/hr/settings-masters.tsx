'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowDownAZ, Loader2, Plus, RotateCcw, Save, Search, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { InfoTip } from '@/components/shared/info-tip';
import { cn } from '@/lib/utils';
import {
  DEFAULT_DESIGNATIONS,
  DEFAULT_GRADES,
  DEFAULT_QUALIFICATIONS,
  DEFAULT_SENIOR_MANAGEMENT_GRADES,
  DEFAULT_SKILLS,
  DEFAULT_TALENT_POOL_CATEGORIES,
  type HrSettings,
} from '@/lib/hr-requirement';
import { HrAlertNotice, HrSection } from './hr-ui';
import { ctcInBasis, ctcPeriodWords, ctcToAnnual } from '@/lib/hr-ctc';
import { useHrCtcBasis } from '@/lib/hr-ctc-basis-store';

/**
 * HR Settings › Masters: grades, designations, qualifications, skills and talent-pool categories as
 * real lists — add one at a time or paste many, remove with a tap, search a long list, sort it, and
 * bring back any shipped entry that was removed. Senior-management grades are picked from the grades;
 * CTC bands are a table, one row per grade.
 */

type Masters = HrSettings['masters'];
type ListKey = 'grades' | 'designations' | 'qualifications' | 'skills' | 'talentPoolCategories';

const LISTS: Array<{ key: ListKey; title: string; noun: string; tip: string; defaults: string[]; sortable: boolean }> = [
  {
    key: 'grades',
    title: 'Grades',
    noun: 'grade',
    tip: 'Kept in the order shown — lowest to highest reads best. As shipped: T trainee, W workmen (W1 skilled … W3 unskilled), S staff and supervisors, E engineers and executives, M management (M1 assistant manager … M7 director).',
    defaults: DEFAULT_GRADES,
    sortable: false,
  },
  {
    key: 'designations',
    title: 'Designations',
    noun: 'designation',
    tip: 'Offered on the requirement form and the manpower plan; a designation not listed can still be typed there.',
    defaults: DEFAULT_DESIGNATIONS,
    sortable: true,
  },
  {
    key: 'qualifications',
    title: 'Qualifications',
    noun: 'qualification',
    tip: 'Offered on the requirement form; anything else can still be typed.',
    defaults: DEFAULT_QUALIFICATIONS,
    sortable: true,
  },
  {
    key: 'skills',
    title: 'Skills',
    noun: 'skill',
    tip: 'Suggested in the skill fields of the requirement form.',
    defaults: DEFAULT_SKILLS,
    sortable: true,
  },
  {
    key: 'talentPoolCategories',
    title: 'Talent pool categories',
    noun: 'category',
    tip: 'What a candidate can be filed under in the talent pool.',
    defaults: DEFAULT_TALENT_POOL_CATEGORIES,
    sortable: true,
  },
];

/** Splits pasted or typed text into entries: new lines, commas and semicolons all separate. */
const splitEntries = (text: string) =>
  text
    .split(/[\n,;]+/)
    .map(entry => entry.trim())
    .filter(Boolean);

/** Adds entries not already present (case-insensitive), keeping the list's order. */
function withAdded(list: string[], entries: string[]): string[] {
  const seen = new Set(list.map(entry => entry.toLowerCase()));
  const next = [...list];
  for (const entry of entries) {
    if (seen.has(entry.toLowerCase())) continue;
    seen.add(entry.toLowerCase());
    next.push(entry);
  }
  return next;
}

const rupees = (value: number) => (value > 0 ? `₹${new Intl.NumberFormat('en-IN').format(value)}` : '');

export function HrMastersSettings({
  masters,
  onChange,
  canEdit,
  saving,
  onSave,
}: {
  masters: Masters;
  onChange: (masters: Masters) => void;
  canEdit: boolean;
  saving: boolean;
  onSave: () => void;
}) {
  const set = <K extends keyof Masters>(key: K, value: Masters[K]) => onChange({ ...masters, [key]: value });

  const saveButton = canEdit ? (
    <Button size="sm" onClick={onSave} disabled={saving} className="gap-1.5">
      {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Save
    </Button>
  ) : null;

  return (
    <div className="space-y-3">
      <HrAlertNotice tone="blue" title="Department, project and location are company-wide">
        Maintain them in{' '}
        <Link href="/settings/department" className="font-semibold underline">
          Settings › Manage Department
        </Link>{' '}
        and{' '}
        <Link href="/settings/project" className="font-semibold underline">
          Settings › Manage Project
        </Link>
        ; a requirement’s location follows its project.
      </HrAlertNotice>

      <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
        {LISTS.slice(0, 1).map(list => (
          <ListCard key={list.key} list={list} value={masters[list.key]} canEdit={canEdit} actions={saveButton} onChange={value => set(list.key, value)} />
        ))}

        <SeniorGradesCard
          grades={masters.grades}
          value={masters.seniorManagementGrades}
          canEdit={canEdit}
          actions={saveButton}
          onChange={value => set('seniorManagementGrades', value)}
        />

        {LISTS.slice(1).map(list => (
          <ListCard key={list.key} list={list} value={masters[list.key]} canEdit={canEdit} actions={saveButton} onChange={value => set(list.key, value)} />
        ))}
      </div>

      <BandsCard grades={masters.grades} value={masters.ctcBands} canEdit={canEdit} actions={saveButton} onChange={value => set('ctcBands', value)} />
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------
 * One list
 * ---------------------------------------------------------------------------------------------- */

function ListCard({
  list,
  value,
  canEdit,
  actions,
  onChange,
}: {
  list: (typeof LISTS)[number];
  value: string[];
  canEdit: boolean;
  actions: React.ReactNode;
  onChange: (value: string[]) => void;
}) {
  const [draft, setDraft] = useState('');
  const [search, setSearch] = useState('');
  const missingDefaults = useMemo(() => {
    const have = new Set(value.map(entry => entry.toLowerCase()));
    return list.defaults.filter(entry => !have.has(entry.toLowerCase()));
  }, [value, list.defaults]);
  const shown = search.trim() ? value.filter(entry => entry.toLowerCase().includes(search.trim().toLowerCase())) : value;

  const add = (text: string) => {
    const entries = splitEntries(text);
    if (!entries.length) return;
    onChange(withAdded(value, entries));
    setDraft('');
  };

  return (
    <HrSection
      title={list.title}
      tip={`${list.tip} A list emptied completely goes back to the shipped entries.`}
      actions={
        <div className="flex items-center gap-1.5">
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-slate-600">{value.length}</span>
          {actions}
        </div>
      }
    >
      <div className="space-y-2.5">
        {canEdit && (
          <div className="flex gap-2">
            <Input
              value={draft}
              placeholder={`Add a ${list.noun}…`}
              aria-label={`Add a ${list.noun}`}
              onChange={event => setDraft(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  add(draft);
                }
              }}
              // Pasting a column from a sheet, or a comma list, adds every entry at once.
              onPaste={event => {
                const text = event.clipboardData.getData('text');
                if (/[\n,;]/.test(text)) {
                  event.preventDefault();
                  add(`${draft}${text}`);
                }
              }}
            />
            <Button variant="outline" className="shrink-0 gap-1.5" disabled={!draft.trim()} onClick={() => add(draft)}>
              <Plus className="h-4 w-4" /> Add
            </Button>
          </div>
        )}

        {value.length > 12 && (
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={event => setSearch(event.target.value)}
              placeholder={`Search ${value.length} ${list.title.toLowerCase()}…`}
              className="h-8 pl-8 text-sm"
              aria-label={`Search ${list.title.toLowerCase()}`}
            />
          </div>
        )}

        <div className="flex max-h-56 flex-wrap content-start gap-1.5 overflow-y-auto rounded-lg border border-slate-100 bg-slate-50/60 p-2">
          {shown.map(entry => (
            <span
              key={entry}
              className="inline-flex max-w-full items-center gap-1 rounded-full border border-slate-200 bg-white py-0.5 pl-2.5 pr-1 text-xs font-medium text-slate-800"
            >
              <span className="truncate">{entry}</span>
              {canEdit && (
                <button
                  type="button"
                  aria-label={`Remove ${entry}`}
                  className="rounded-full p-0.5 text-slate-400 hover:bg-rose-50 hover:text-rose-700"
                  onClick={() => onChange(value.filter(item => item !== entry))}
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </span>
          ))}
          {shown.length === 0 && (
            <span className="px-1 py-0.5 text-xs text-muted-foreground">{search.trim() ? 'Nothing matches.' : `No ${list.title.toLowerCase()} yet.`}</span>
          )}
        </div>

        {canEdit && (missingDefaults.length > 0 || list.sortable) && (
          <div className="flex flex-wrap gap-2">
            {missingDefaults.length > 0 && (
              <Button size="sm" variant="ghost" className="h-7 gap-1.5 text-xs" onClick={() => onChange(withAdded(value, missingDefaults))}>
                <RotateCcw className="h-3.5 w-3.5" /> Add {missingDefaults.length} suggested
              </Button>
            )}
            {list.sortable && value.length > 1 && (
              <Button
                size="sm"
                variant="ghost"
                className="h-7 gap-1.5 text-xs"
                onClick={() => onChange([...value].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })))}
              >
                <ArrowDownAZ className="h-3.5 w-3.5" /> Sort A–Z
              </Button>
            )}
          </div>
        )}
      </div>
    </HrSection>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Senior-management grades — picked from the grades
 * ---------------------------------------------------------------------------------------------- */

function SeniorGradesCard({
  grades,
  value,
  canEdit,
  actions,
  onChange,
}: {
  grades: string[];
  value: string[];
  canEdit: boolean;
  actions: React.ReactNode;
  onChange: (value: string[]) => void;
}) {
  // A senior grade since removed from the grades still shows, so it can be taken off.
  const options = withAdded(grades, value);
  const toggle = (grade: string) => onChange(value.includes(grade) ? value.filter(entry => entry !== grade) : [...value, grade]);

  return (
    <HrSection
      title="Senior management grades"
      tip={`Requirements for these grades take the senior-management approval rule (HR Settings › Approvals). Tap a grade to include it. Shipped: ${DEFAULT_SENIOR_MANAGEMENT_GRADES.join(', ')}.`}
      actions={
        <div className="flex items-center gap-1.5">
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-slate-600">{value.length}</span>
          {actions}
        </div>
      }
    >
      <div className="flex flex-wrap gap-1.5">
        {options.map(grade => {
          const on = value.includes(grade);
          return (
            <button
              key={grade}
              type="button"
              disabled={!canEdit}
              aria-pressed={on}
              onClick={() => toggle(grade)}
              className={cn(
                'rounded-full border px-3 py-1 text-xs font-semibold transition-colors disabled:cursor-default',
                on ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-300',
                !grades.includes(grade) && 'line-through opacity-70',
              )}
            >
              {grade}
            </button>
          );
        })}
        {options.length === 0 && <span className="text-xs text-muted-foreground">Add grades first.</span>}
      </div>
    </HrSection>
  );
}

/* ------------------------------------------------------------------------------------------------
 * CTC bands — one row per grade
 * ---------------------------------------------------------------------------------------------- */

function BandsCard({
  grades,
  value,
  canEdit,
  actions,
  onChange,
}: {
  grades: string[];
  value: Masters['ctcBands'];
  canEdit: boolean;
  actions: React.ReactNode;
  onChange: (value: Masters['ctcBands']) => void;
}) {
  const update = (index: number, patch: Partial<Masters['ctcBands'][number]>) =>
    onChange(value.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  const banded = new Set(value.map(row => row.grade));
  const unbanded = grades.filter(grade => !banded.has(grade));
  // Typed in the CTC basis (CTC rules › CTC basis), kept as the annual figure.
  const ctcBasis = useHrCtcBasis();
  const period = ctcPeriodWords(ctcBasis);
  const typed = (annual: number) => (annual > 0 ? ctcInBasis(annual, ctcBasis) : '');
  const stored = (text: string) => Math.max(0, ctcToAnnual(text, ctcBasis));
  const storedHint = (annual: number) => (ctcBasis === 'monthly' ? `${rupees(annual)} a year` : rupees(annual));

  return (
    <HrSection
      title="CTC bands by grade"
      tip={`CTC in rupees, ${period} (HR Settings › CTC rules › CTC basis), kept as the annual figure. A requirement or selection above its grade's band (plus the tolerance under CTC rules) needs compensation approval. A grade with no band is not checked. No figures are shipped: these are the company's own.`}
      actions={
        <div className="flex items-center gap-1.5">
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-slate-600">{value.length}</span>
          {actions}
        </div>
      }
    >
      <div className="space-y-2">
        {value.length > 0 && (
          <div className="hidden grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1.4fr)_2.25rem] gap-2 px-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground sm:grid">
            <span>Grade</span>
            <span>Minimum (₹ {period})</span>
            <span>Maximum (₹ {period})</span>
            <span />
          </div>
        )}
        {value.map((band, index) => {
          const inverted = band.min > 0 && band.max > 0 && band.min > band.max;
          return (
            <div key={index} className="grid grid-cols-1 items-start gap-2 rounded-lg border border-slate-100 p-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1.4fr)_2.25rem] sm:border-0 sm:p-0">
              <Select value={band.grade || ''} disabled={!canEdit} onValueChange={grade => update(index, { grade })}>
                <SelectTrigger aria-label="Grade"><SelectValue placeholder="Grade" /></SelectTrigger>
                <SelectContent className="max-h-72">
                  {withAdded(grades, band.grade ? [band.grade] : []).map(grade => (
                    <SelectItem key={grade} value={grade} disabled={grade !== band.grade && banded.has(grade)}>
                      {grade}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <div className="min-w-0">
                <Input
                  type="number"
                  inputMode="numeric"
                  aria-label={`Minimum for ${band.grade || 'this grade'}`}
                  disabled={!canEdit}
                  placeholder="Minimum"
                  value={typed(band.min)}
                  onChange={event => update(index, { min: stored(event.target.value) })}
                />
                {band.min > 0 && <p className="mt-0.5 text-[11px] tabular-nums text-muted-foreground">{storedHint(band.min)}</p>}
              </div>
              <div className="min-w-0">
                <Input
                  type="number"
                  inputMode="numeric"
                  aria-label={`Maximum for ${band.grade || 'this grade'}`}
                  disabled={!canEdit}
                  placeholder="Maximum"
                  value={typed(band.max)}
                  onChange={event => update(index, { max: stored(event.target.value) })}
                />
                {band.max > 0 && (
                  <p className={cn('mt-0.5 text-[11px] tabular-nums', inverted ? 'font-medium text-rose-700' : 'text-muted-foreground')}>
                    {inverted ? 'Below the minimum' : storedHint(band.max)}
                  </p>
                )}
              </div>
              {canEdit && (
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-9 w-9 text-rose-700"
                  aria-label={`Remove the ${band.grade || 'blank'} band`}
                  onClick={() => onChange(value.filter((_, i) => i !== index))}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              )}
            </div>
          );
        })}

        {value.length === 0 && (
          <p className="rounded-lg border border-dashed border-slate-200 p-3 text-center text-xs text-muted-foreground">
            No bands — no requirement or offer is checked against a salary ceiling.
          </p>
        )}

        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              className="gap-1.5"
              onClick={() => onChange([...value, { grade: unbanded[0] || '', min: 0, max: 0 }])}
            >
              <Plus className="h-3.5 w-3.5" /> Add band
            </Button>
            {unbanded.length > 1 && (
              <Button
                size="sm"
                variant="ghost"
                className="gap-1.5"
                onClick={() => onChange([...value, ...unbanded.map(grade => ({ grade, min: 0, max: 0 }))])}
              >
                <Plus className="h-3.5 w-3.5" /> A row for each of the {unbanded.length} grades without one
              </Button>
            )}
          </div>
        )}
      </div>
    </HrSection>
  );
}
