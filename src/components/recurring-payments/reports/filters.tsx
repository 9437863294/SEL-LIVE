'use client';

import { useCallback, useMemo, useState } from 'react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { PaymentObligation } from '@/lib/recurring-payments';
import { cn } from '@/lib/utils';
import { departmentNameOf, projectNameOf, type ScopeNames } from '../dashboard/figures';
import { useGlobalScopes } from '../use-global-scopes';

export interface Option {
  value: string;
  label: string;
}

/** The filter value meaning "do not filter". Radix selects cannot hold an empty string. */
export const ALL = 'all';

/** A filter's drop-down. With `allLabel` it opens with a "do not filter" entry. */
export function OptionSelect({
  label,
  value,
  options,
  onChange,
  allLabel,
  id,
  className,
}: {
  label: string;
  value: string;
  options: readonly Option[];
  onChange: (value: string) => void;
  allLabel?: string;
  /** Give it inside `RpFilterField`, whose label points at it. */
  id?: string;
  className?: string;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id} aria-label={label} className={cn('text-left [&>span]:truncate', !id && 'sm:max-w-[13rem]', className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="max-h-80">
        {allLabel && <SelectItem value={ALL}>{allLabel}</SelectItem>}
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Distinct values as options, in alphabetical order; blanks left out. */
export const optionsOf = (values: Array<string | undefined>): Option[] =>
  [...new Set(values.map((value) => value?.trim()).filter((value): value is string => Boolean(value)))]
    .sort((a, b) => a.localeCompare(b))
    .map((value) => ({ value, label: value }));

/** The query string a report was opened with. */
export type ReportParams = { get(name: string): string | null } | null;

/** A filter's starting value from the link that opened the report; "do not filter" without one. */
export const askedFor = (params: ReportParams | undefined, name: string) => (params?.get(name) || '').trim() || ALL;

/**
 * Project and department filters. They start from the link that opened the report
 * (`?project=&department=`) and are the reader's own after that, so clearing one does not bring it
 * back. Each takes an id, or a name for records from before ids were stored.
 *
 * A payment belongs to the project its id names today, and to the name stored on it only when that
 * id is unknown: the dashboard's own rule, so a figure there opens on the rows it counted.
 */
export function useReportScope(payments: PaymentObligation[], params?: ReportParams) {
  const { projects, departments, loading } = useGlobalScopes();
  const [project, setProject] = useState(() => askedFor(params, 'project'));
  const [department, setDepartment] = useState(() => askedFor(params, 'department'));

  const names = useMemo<ScopeNames>(
    () => ({
      projects: new Map(projects.map((item) => [item.id, item.projectName])),
      departments: new Map(departments.map((item) => [item.id, item.name])),
    }),
    [projects, departments],
  );
  const projectOptions = useMemo(
    () => scopeOptions(names.projects, payments.map((payment) => ({ id: payment.projectId, name: projectNameOf(payment, names) })), project, loading),
    [names, payments, project, loading],
  );
  const departmentOptions = useMemo(
    () => scopeOptions(names.departments, payments.map((payment) => ({ id: payment.departmentId, name: departmentNameOf(payment, names) })), department, loading),
    [names, payments, department, loading],
  );

  const matches = useCallback(
    (payment: PaymentObligation) =>
      (project === ALL || payment.projectId === project || projectNameOf(payment, names) === (names.projects.get(project) ?? project)) &&
      (department === ALL || payment.departmentId === department || departmentNameOf(payment, names) === (names.departments.get(department) ?? department)),
    [project, department, names],
  );

  const labelOf = (options: Option[], value: string) => options.find((option) => option.value === value)?.label;
  return {
    project,
    setProject,
    projectOptions,
    department,
    setDepartment,
    departmentOptions,
    matches,
    activeCount: Number(project !== ALL) + Number(department !== ALL),
    /** For the printed heading. */
    label: [labelOf(projectOptions, project) ?? 'All projects', labelOf(departmentOptions, department)].filter(Boolean).join(' · '),
    reset: () => {
      setProject(ALL);
      setDepartment(ALL);
    },
  };
}

/**
 * One option per name some payment carries, inactive projects included: a closed one still has a
 * payment history to report on. The value is the id, or the name where no id is known. The chosen
 * value is always offered, or a link to a project with no payments would show an empty control over
 * an active filter.
 */
function scopeOptions(entries: ReadonlyMap<string, string>, used: Array<{ id?: string; name: string }>, chosen: string, loading: boolean): Option[] {
  const idByName = new Map<string, string>();
  for (const { id, name } of used) {
    if (name && !idByName.has(name)) idByName.set(name, id && entries.has(id) ? id : [...entries].find(([, entry]) => entry === name)?.[0] ?? name);
  }
  // Two entries can share a name; the one the link asked for keeps its own id as the value.
  const chosenName = entries.get(chosen);
  if (chosenName && idByName.has(chosenName)) idByName.set(chosenName, chosen);
  const options = [...idByName].map(([label, value]) => ({ value, label }));
  if (chosen !== ALL && !options.some((option) => option.value === chosen)) options.push({ value: chosen, label: chosenName ?? (loading ? 'Loading…' : chosen) });
  return options.sort((a, b) => a.label.localeCompare(b.label));
}
