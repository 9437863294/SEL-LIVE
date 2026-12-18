'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Download, Loader2, Plus, Sparkles, Users } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import {
  HR_COLLECTIONS,
  isRecruitingStatus,
  matchTalentPool,
  type Candidate,
  type HrRequirement,
  type HrSettings,
  type TalentPoolEntry,
} from '@/lib/hr-requirement';
import { HrControlError, addToTalentPool, createApplication } from '@/lib/hr-requirement-service';
import { TALENT_POOL_ADD_FORM } from '@/lib/hr-fields/talent-pool';
import { HrControlledField, useHrFormFields } from './hr-fields';
import { HrDeleteButton } from './hr-delete-button';
import { HR_DIALOG_FIELD, HR_DIALOG_PRIMARY, HrDialogSection, HrThemedDialog } from './hr-dialog-kit';
import { exportRowsToExcel } from '@/lib/report-excel';
import {
  HrCellLink,
  HrDataList,
  HrEmptyState,
  HrLoader,
  HrSection,
  type HrListColumn,
} from './hr-ui';
import { useHrCollection, useHrConfig, useHrPermissions } from './use-hr-config';
import { HR_PURPLE, HrHeroBanner } from './hr-hero';
import { FilterBar } from '@/components/shared/filter-bar';
import { TableCard } from '@/components/shared/table-card';

/**
 * The talent pool of spec section 48 — good candidates who were not hired, kept findable.
 *
 * The screen's real value is the matching panel: pick an open requirement and it scores the pool
 * against that requirement's skills, designation, experience band and location, and offers to add the
 * best matches straight into the pipeline. That is what turns "we interviewed someone suitable eight
 * months ago" from a memory into a shortlist.
 */

export default function TalentPool() {
  const { toast } = useToast();
  const { settings, actor, loading: configLoading } = useHrConfig();
  const permissions = useHrPermissions();
  const { rows: pool, loading } = useHrCollection<TalentPoolEntry>(HR_COLLECTIONS.talentPool);
  const { rows: candidates } = useHrCollection<Candidate>(HR_COLLECTIONS.candidates);
  const { rows: requirements } = useHrCollection<HrRequirement>(HR_COLLECTIONS.requirements);

  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [matchAgainst, setMatchAgainst] = useState('none');
  const [addOpen, setAddOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const active = useMemo(() => pool.filter(entry => entry.active !== false), [pool]);

  const categories = useMemo(() => {
    const set = new Set(active.map(entry => entry.category).filter(Boolean));
    settings.masters.talentPoolCategories.forEach(value => set.add(value));
    return Array.from(set).sort();
  }, [active, settings.masters.talentPoolCategories]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return active
      .filter(entry => (category === 'all' ? true : entry.category === category))
      .filter(entry =>
        term
          ? [entry.candidateName, entry.designation, entry.location, ...(entry.skills || [])]
              .filter(Boolean)
              .join(' ')
              .toLowerCase()
              .includes(term)
          : true,
      )
      .sort((a, b) => (b.addedAt?.toMillis?.() || 0) - (a.addedAt?.toMillis?.() || 0));
  }, [active, category, search]);

  const openRequirements = useMemo(
    () => requirements.filter(requirement => isRecruitingStatus(requirement.status)),
    [requirements],
  );

  const targetRequirement = openRequirements.find(row => row.id === matchAgainst) || null;

  const matches = useMemo(() => {
    if (!targetRequirement) return [];
    return matchTalentPool(
      {
        designation: targetRequirement.designation,
        mandatorySkills: targetRequirement.skills?.mandatorySkills?.length
          ? targetRequirement.skills.mandatorySkills
          : targetRequirement.skills?.primarySkills,
        preferredSkills: targetRequirement.skills?.preferredSkills,
        minExperienceYears: targetRequirement.minExperienceYears,
        maxExperienceYears: targetRequirement.maxExperienceYears,
        locationId: targetRequirement.locationId,
        location: targetRequirement.location,
      },
      active,
      { limit: 20 },
    );
  }, [targetRequirement, active]);

  const addToPipeline = async (candidateId: string, candidateName: string) => {
    if (!actor || !targetRequirement) return;
    setBusyId(candidateId);
    try {
      await createApplication({ requirementId: targetRequirement.id, candidateId, source: 'Talent Pool' }, actor);
      toast({ title: 'Added to the pipeline', description: `${candidateName} → ${targetRequirement.requirementNumber}` });
    } catch (error) {
      toast({
        title: 'Could not add',
        description: error instanceof HrControlError || error instanceof Error ? error.message : 'Something went wrong.',
        variant: 'destructive',
      });
    } finally {
      setBusyId(null);
    }
  };

  const columns: Array<HrListColumn<TalentPoolEntry>> = [
    {
      header: 'Candidate',
      mobile: 'title',
      cell: row => (
        <HrCellLink href={`/hr/candidates/${row.candidateId}`} className="font-medium text-slate-800 hover:text-indigo-700 hover:underline">
          {row.candidateName}
        </HrCellLink>
      ),
    },
    { header: 'Category', mobile: 'aside', cell: row => <Badge variant="outline">{row.category}</Badge> },
    { header: 'Designation', cell: row => row.designation || '—' },
    {
      header: 'Experience',
      align: 'right',
      cell: row => (row.totalExperienceYears ? `${row.totalExperienceYears} yrs` : '—'),
    },
    { header: 'Location', className: 'hidden lg:table-cell', cell: row => row.location || '—' },
    {
      header: 'Skills',
      className: 'hidden xl:table-cell',
      cell: row => (
        <div className="flex flex-wrap gap-1">
          {(row.skills || []).slice(0, 4).map(skill => (
            <Badge key={skill} variant="neutral">{skill}</Badge>
          ))}
          {(row.skills || []).length > 4 && <span className="text-[10px] text-muted-foreground">+{(row.skills || []).length - 4}</span>}
        </div>
      ),
    },
    { header: 'Why in the pool', className: 'hidden lg:table-cell', cell: row => row.addedReason || '—' },
    { header: 'Added', cell: row => row.addedAt?.toDate?.().toLocaleDateString('en-IN') || '—' },
    // Only for those who may remove: a footer column makes every phone card a plain card (the name
    // stays a link), and an empty one would draw a bare divider under each.
    ...(permissions.can('Remove', 'Talent Pool') || permissions.can('Delete', 'Talent Pool')
      ? [
          {
            header: 'Actions',
            mobile: 'footer' as const,
            className: 'w-10',
            cell: (row: TalentPoolEntry) => <HrDeleteButton kind="talentPool" id={row.id} name={row.candidateName} />,
          },
        ]
      : []),
  ];

  if (loading || configLoading) return <HrLoader label="Loading the talent pool…" />;

  return (
    <div>
      <HrHeroBanner
        eyebrow="PEOPLE & CULTURE · TALENT"
        title="Talent Pool"
        subtitle="Good candidates who were not hired, kept for future requirements."
        actions={
          <>
            {permissions.can('Add', 'Talent Pool') && (
              <Button className="gap-2 text-white" style={{ background: HR_PURPLE }} onClick={() => setAddOpen(true)}>
                <Plus className="h-4 w-4" /> Add to pool
              </Button>
            )}
            {permissions.can('Export', 'Talent Pool') && (
              <Button
                variant="outline"
                className="gap-2 bg-white"
                onClick={() =>
                  exportRowsToExcel(
                    'Talent Pool',
                    filtered.map(row => ({
                      Candidate: row.candidateName,
                      Category: row.category,
                      Designation: row.designation || '',
                      Experience: row.totalExperienceYears || '',
                      Location: row.location || '',
                      Skills: (row.skills || []).join(', '),
                      Reason: row.addedReason || '',
                      Added: row.addedAt?.toDate?.().toLocaleDateString('en-IN') || '',
                    })),
                  )
                }
              >
                <Download className="h-4 w-4" /> Export
              </Button>
            )}
          </>
        }
      />

      {/* The matching panel — the reason this screen exists (spec section 48). */}
      <HrSection
        title="Match against an open requirement"
        description="Scored on skills, designation, experience band and location."
        className="mb-4"
      >
        <div className="sm:w-96">
          <Label className="text-xs">Requirement</Label>
          <Select value={matchAgainst} onValueChange={setMatchAgainst}>
            <SelectTrigger><SelectValue placeholder="Select an open requirement" /></SelectTrigger>
            <SelectContent className="max-h-72">
              <SelectItem value="none">None selected</SelectItem>
              {openRequirements.map(requirement => (
                <SelectItem key={requirement.id} value={requirement.id}>
                  {requirement.requirementNumber} · {requirement.designation}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {targetRequirement && (
          <div className="mt-3">
            {matches.length === 0 ? (
              <p className="py-4 text-center text-sm text-muted-foreground">
                No pool candidates score highly enough against {targetRequirement.designation}.
              </p>
            ) : (
              <>
                <p className="mb-2 text-sm font-medium text-slate-700">
                  {matches.length} previously shortlisted {matches.length === 1 ? 'candidate matches' : 'candidates match'} this
                  requirement.
                </p>
                <div className="space-y-2">
                  {matches.map(match => (
                    <div
                      key={match.candidate.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white p-2.5"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <Link
                            href={`/hr/candidates/${match.candidate.candidateId}`}
                            className="truncate text-sm font-medium text-slate-800 hover:text-indigo-700 hover:underline"
                          >
                            {match.candidate.candidateName}
                          </Link>
                          <Badge variant="neutral" className="shrink-0 tabular-nums">{match.score}% match</Badge>
                        </div>
                        <p className="truncate text-[11px] text-muted-foreground">
                          {match.reasons.join(' · ') || match.candidate.category}
                        </p>
                      </div>
                      {permissions.can('Add Candidate', 'Pipeline') && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="gap-1.5"
                          disabled={busyId === match.candidate.candidateId}
                          onClick={() => addToPipeline(match.candidate.candidateId, match.candidate.candidateName)}
                        >
                          {busyId === match.candidate.candidateId ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Plus className="h-3.5 w-3.5" />
                          )}
                          Add to pipeline
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
      </HrSection>

      <TableCard
        title="Pool candidates"
        count={filtered.length}
        total={active.length}
        noun="candidate"
        toolbar={
          <FilterBar
            search={{ value: search, onChange: setSearch, placeholder: 'Name, designation, skill, location' }}
            activeCount={category !== 'all' ? 1 : 0}
            onClear={() => {
              setSearch('');
              setCategory('all');
            }}
          >
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger aria-label="Category"><SelectValue /></SelectTrigger>
              <SelectContent className="max-h-64">
                <SelectItem value="all">All categories</SelectItem>
                {categories.map(value => (
                  <SelectItem key={value} value={value}>{value}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FilterBar>
        }
      >
        <div className="p-3 sm:p-0">
          <HrDataList
            frameless
            rows={filtered}
            columns={columns}
            cardHref={row => `/hr/candidates/${row.candidateId}`}
            empty={
              <HrEmptyState
                icon={Sparkles}
                title="The talent pool is empty"
                description="Candidates moved to the talent pool from a pipeline land here, and can be added to a future requirement in one click."
              />
            }
          />
        </div>
      </TableCard>

      <AddToPoolDialog open={addOpen} onOpenChange={setAddOpen} candidates={candidates} categories={categories} settings={settings} />
    </div>
  );
}

/**
 * Adds a candidate to the talent pool. Exported for the Candidate Database's row menu, which opens it
 * with `initialCandidateId` already chosen (mount it with a `key` per candidate so the choice resets).
 */
export function AddToPoolDialog({
  open,
  onOpenChange,
  candidates,
  categories,
  settings,
  initialCandidateId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  candidates: Candidate[];
  categories: string[];
  settings: HrSettings;
  initialCandidateId?: string;
}) {
  const { toast } = useToast();
  const { actor } = useHrConfig();
  const fields = useHrFormFields(settings, TALENT_POOL_ADD_FORM);
  const [candidateId, setCandidateId] = useState(initialCandidateId || '');
  const [category, setCategory] = useState('');
  const [reason, setReason] = useState('');
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);

  const available = useMemo(() => {
    const term = search.trim().toLowerCase();
    const list = candidates
      .filter(row => !row.doNotHire)
      .filter(row => (term ? [row.name, row.mobile, row.currentDesignation].filter(Boolean).join(' ').toLowerCase().includes(term) : true))
      .slice(0, 50);
    // The chosen candidate stays listed even when the first 50 do not include them.
    const chosen = candidates.find(row => row.id === candidateId);
    return chosen && !list.includes(chosen) ? [chosen, ...list] : list;
  }, [candidates, search, candidateId]);

  const chosenCandidate = candidates.find(row => row.id === candidateId);
  const gap = fields.missing({ reason });
  /** What still stands between the form and Add, in the order it is filled in; null when it can be saved. */
  const blocker = !candidateId
    ? 'Select a candidate.'
    : !category
      ? 'Select a category.'
      : gap
        ? `${gap} is required.`
        : null;

  const submit = async () => {
    if (!actor) return;
    const candidate = candidates.find(row => row.id === candidateId);
    if (!candidate) return;
    if (gap) {
      toast({ title: 'Could not add', description: `${gap} is required.`, variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      await addToTalentPool({ candidateId, candidateName: candidate.name, category, reason }, actor);
      toast({ title: 'Added to the talent pool' });
      setCandidateId('');
      setReason('');
      onOpenChange(false);
    } catch (error) {
      toast({
        title: 'Could not add',
        description: error instanceof HrControlError || error instanceof Error ? error.message : 'Something went wrong.',
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <HrThemedDialog
      open={open}
      onOpenChange={onOpenChange}
      eyebrow="PEOPLE & CULTURE · TALENT"
      title="Add to the talent pool"
      subtitle="Keep a good candidate findable for the next requirement."
      size="md"
      preventClose={saving}
      message={blocker || `${chosenCandidate?.name || 'The candidate'} will be kept in the talent pool under ${category}.`}
      messageTone={blocker ? 'warn' : 'muted'}
      actions={
        <>
          <Button type="button" variant="outline" disabled={saving} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            onClick={submit}
            disabled={saving || !candidateId || !category}
            className={cn('gap-2', HR_DIALOG_PRIMARY)}
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />} Add
          </Button>
        </>
      }
    >
      <HrDialogSection tone="violet" icon={Users} title="Candidate">
        <div className="min-w-0">
          <Label className="text-xs">Search candidates</Label>
          <Input
            className={HR_DIALOG_FIELD}
            value={search}
            onChange={event => setSearch(event.target.value)}
            placeholder="Name, mobile, designation"
          />
        </div>
        <HrControlledField setting={fields.field('candidateId')}>
          <Select value={candidateId} onValueChange={setCandidateId}>
            <SelectTrigger className={cn(HR_DIALOG_FIELD, 'text-left [&>span]:truncate')}>
              <SelectValue placeholder="Select candidate" />
            </SelectTrigger>
            <SelectContent className="max-h-64">
              {available.map(row => (
                <SelectItem key={row.id} value={row.id}>
                  {row.name}
                  {row.currentDesignation ? ` · ${row.currentDesignation}` : ''}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </HrControlledField>
      </HrDialogSection>

      <HrDialogSection tone="mint" icon={Sparkles} title="Pool entry" columns={1}>
        <HrControlledField setting={fields.field('category')}>
          <Select value={category} onValueChange={setCategory}>
            <SelectTrigger className={cn(HR_DIALOG_FIELD, 'text-left [&>span]:truncate')}>
              <SelectValue placeholder="Select category" />
            </SelectTrigger>
            <SelectContent className="max-h-64">
              {categories.map(value => (
                <SelectItem key={value} value={value}>{value}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </HrControlledField>
        <HrControlledField setting={fields.field('reason')}>
          <Textarea
            rows={3}
            className={HR_DIALOG_FIELD}
            value={reason}
            onChange={event => setReason(event.target.value)}
            placeholder="e.g. Strong 220KV substation background; role went to a stronger candidate."
          />
        </HrControlledField>
      </HrDialogSection>
    </HrThemedDialog>
  );
}
