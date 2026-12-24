"use client";

/**
 * The rules one project works out its earned value by: what supply earns at each stage, when the
 * figures turn red, what a risk score stands for, other shares for some items, and which erection is
 * followed tower by tower.
 *
 * What is changed is kept here until it is saved, all of it at once. The page gives this a key of
 * the project, so nothing typed for one can be saved to another.
 */

import { useMemo, useState, type ReactNode } from "react";
import { ArrowUp, Eye, ListTree, Pencil, Plus, RotateCcw, Trash2 } from "lucide-react";
import {
  FIGURES,
  PLAN_CARD,
  Tip,
  failureMessage,
  formatWhen,
} from "@/components/project-management/controls/baseline-frame";
import { PlanLeaveGuard } from "@/components/project-management/controls/baseline-leave-guard";
import { EarningRuleDialog } from "@/components/project-management/controls/earned-value-rule-dialog";
import type { LoadedRules } from "@/components/project-management/controls/earned-value-rules-data";
import { NumberRow, SharesList } from "@/components/project-management/controls/earned-value-shares";
import { PmDataList, PmEmptyState, type PmListColumn } from "@/components/project-management/pm-shell";
import {
  INVALID_CONTROL,
  SettingsField,
  SettingsFieldError,
  focusSettingsField,
} from "@/components/project-management/settings-form-kit";
import { SettingsSaveBar } from "@/components/project-management/settings-unsaved";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import {
  ALL_TOWER_ACTIVITIES,
  DEFAULT_PROJECT_CONTROL_SETTINGS,
  SUPPLY_EARNING_STAGES,
  type ProjectControlSettings,
  type SupplyEarningOverride,
  type SupplyEarningStage,
} from "@/lib/project-control-settings";
import {
  RISK_SCORES,
  changedRules,
  overrideName,
  overrideRows,
  raiseOverride,
  readRules,
  readShares,
  ruleProblems,
  rulesForm,
  setTowerMeasure,
  supplyCategories,
  supplyScopes,
  towerActivityChoices,
  towerMeasureRows,
  usualRules,
  wrongChances,
  type OverrideRow,
  type RulePlace,
  type RulesForm,
  type TowerMeasureRow,
} from "@/lib/project-control-settings-form";
import { PROBABILITY_WORDS } from "@/lib/project-management-controls-register";
import { cn } from "@/lib/utils";

const FIELD = "earned-value-rules";
/** The choice of the JMC, for a select that cannot hold an empty value. */
const BY_JMC = "jmc";

/** The stages by the names their registers go by, short enough for a column. */
const STAGE_COLUMNS: Record<SupplyEarningStage, string> = {
  po: "PO (%)",
  drawing: "Drawing (%)",
  mc: "MC (%)",
  manufacturing: "Made (%)",
  inspection: "Inspection (%)",
  mdcc: "MDCC (%)",
  di: "DI (%)",
  grn: "GRN (%)",
  mvac: "MVAC (%)",
};

export function EarnedValueRulesView({
  rules,
  canEdit,
  onSave,
}: {
  rules: LoadedRules;
  canEdit: boolean;
  /** Refused when the rules are no longer at the revision the change was made from. */
  onSave: (settings: ProjectControlSettings, basedOn: number) => Promise<void>;
}) {
  const { toast } = useToast();
  const { settings: saved, groups, activities } = rules;
  /** What is changed, and the revision it was changed from; `null` until something is. */
  const [edited, setEdited] = useState<{ form: RulesForm; revision: number } | null>(null);
  const [failure, setFailure] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  /** The rule being changed, by its place in the list; `null` for a new one. */
  const [openRule, setOpenRule] = useState<number | null>(null);
  const [isRuleOpen, setIsRuleOpen] = useState(false);

  const form = useMemo(() => edited?.form ?? rulesForm(saved), [edited, saved]);
  const changed = changedRules(form, saved);
  const isChanged = edited !== null && changed.length > 0;
  const problems = ruleProblems(form, saved);
  const isLocked = !canEdit || isSaving;

  const change = (next: Partial<RulesForm>) => {
    setEdited((state) => ({
      form: { ...(state?.form ?? rulesForm(saved)), ...next },
      revision: state?.revision ?? rules.revision,
    }));
    setFailure("");
  };
  const problemAt = (place: RulePlace) => problems.find((problem) => problem.place === place)?.message;

  const save = async () => {
    const [problem] = problems;
    if (problem) {
      const place = problem.place === "chances" ? `chance-${wrongChances(form.chances)[0] ?? 1}` : problem.place;
      focusSettingsField(`${FIELD}-${place}`);
      return;
    }
    setIsSaving(true);
    setFailure("");
    try {
      await onSave(readRules(form, saved), edited?.revision ?? rules.revision);
      setEdited(null);
      toast({
        title: "Rules saved",
        description: "Today’s earned value goes by them from now on. Months already saved keep their figures.",
      });
    } catch (error) {
      setFailure(failureMessage(error));
    } finally {
      setIsSaving(false);
    }
  };

  const openRuleAt = (index: number | null) => {
    setOpenRule(index);
    setIsRuleOpen(true);
  };
  const keepRule = (override: SupplyEarningOverride) =>
    change({
      overrides:
        openRule === null
          ? [...form.overrides, override]
          : form.overrides.map((entry, index) => (index === openRule ? override : entry)),
    });

  const shares = readShares(form.shares);
  const isUsual = changedRules(form, DEFAULT_PROJECT_CONTROL_SETTINGS).length === 0;
  const savedOn = formatWhen(rules.savedAt);

  return (
    <>
      {canEdit ? null : (
        <p className="flex items-start gap-2.5 rounded-2xl border border-border/60 bg-card px-4 py-3 text-sm text-muted-foreground shadow-sm sm:px-5">
          <Eye className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          You can look at these rules, not change them. Changing them needs “Edit Settings” on Project Controls for this
          project.
        </p>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section aria-label="What supply earns at each stage" className={cn(PLAN_CARD, "min-w-0")}>
          <Heading title="What supply earns at each stage">
            An order is not a delivery. Every stage an item passes earns its share of the item’s value, in step with the
            quantity that has passed it, and all of them together make 100%.
          </Heading>
          <div className="mt-3">
            <SharesList id={FIELD} shares={form.shares} onChange={(shares) => change({ shares })} disabled={isLocked} />
          </div>
        </section>

        <div className="min-w-0 space-y-4">
          <section aria-label="When the figures turn red" className={PLAN_CARD}>
            <Heading title="When the figures turn red">
              An index of 1 means exactly as planned. Between 1 and the limit the Earned value page shows amber, and below
              the limit red.
            </Heading>
            <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
              <LimitField
                place="spiRedBelow"
                label="Behind plan when SPI is below"
                info="SPI is the value of the work done divided by the value of the work planned by the same day."
                note={(limit) => `Red when less than ₹${limit} is done for ₹1 planned.`}
                value={form.spiRedBelow}
                error={problemAt("spiRedBelow")}
                disabled={isLocked}
                onChange={(spiRedBelow) => change({ spiRedBelow })}
              />
              <LimitField
                place="cpiRedBelow"
                label="Over budget when CPI is below"
                info="CPI is the value of the work done divided by what it has cost."
                note={(limit) => `Red when less than ₹${limit} is earned for ₹1 spent.`}
                value={form.cpiRedBelow}
                error={problemAt("cpiRedBelow")}
                disabled={isLocked}
                onChange={(cpiRedBelow) => change({ cpiRedBelow })}
              />
            </div>
            <div className="mt-4 flex min-w-0 items-center gap-3 border-t border-border/60 pt-3">
              <span className="flex min-w-0 flex-1 items-center gap-2.5">
                <Label htmlFor={`${FIELD}-verified`} className="min-w-0 text-sm font-medium leading-snug">
                  Saved months count only verified work
                </Label>
                <Tip about="saved months">
                  Tower work that is recorded but not yet verified is then left out of a saved month. Both figures are kept
                  with the month, so this can be switched back at any time.
                </Tip>
              </span>
              <Switch
                id={`${FIELD}-verified`}
                checked={form.closeOnVerifiedProgress}
                onCheckedChange={(closeOnVerifiedProgress) => change({ closeOnVerifiedProgress })}
                disabled={isLocked}
              />
            </div>
          </section>

          <RiskCard form={form} problemAt={problemAt} disabled={isLocked} onChange={change} />
        </div>
      </div>

      <RulesForItems
        rows={overrideRows(form.overrides, groups)}
        problems={problems.filter((problem) => problem.place === "overrides").map((problem) => problem.message)}
        canAdd={groups !== null && supplyScopes(groups).length + supplyCategories(groups, "").length > 0}
        hasBoq={groups !== null}
        canEdit={!isLocked}
        onOpen={openRuleAt}
        onChange={(overrides) => change({ overrides })}
        overrides={form.overrides}
      />

      <TowerLinks
        rows={groups ? towerMeasureRows(groups, form.towerMeasures, activities) : null}
        activities={activities}
        disabled={isLocked}
        onChange={(groupKey, activity) =>
          change({ towerMeasures: setTowerMeasure(form.towerMeasures, groupKey, activity) })
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="min-w-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">
          {rules.revision > 0
            ? `Last changed${rules.savedByName ? ` by ${rules.savedByName}` : ""}${savedOn === "—" ? "" : ` on ${savedOn}`}.`
            : "These are the usual rules. Nobody has changed them for this project."}
        </p>
        {canEdit && !isUsual ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="min-h-9"
            disabled={isSaving}
            onClick={() => setIsResetting(true)}
          >
            <RotateCcw className="mr-2 h-3.5 w-3.5" aria-hidden="true" />
            Back to the usual rules
          </Button>
        ) : null}
      </div>

      {isChanged ? (
        <SettingsSaveBar
          summary={
            failure ? (
              <SettingsFieldError>{failure}</SettingsFieldError>
            ) : problems.length ? (
              <span className="text-rose-700">
                {problems.length === 1 ? "1 thing" : `${problems.length} things`} to put right before saving
              </span>
            ) : (
              `Not saved yet: ${changed.join(", ")}`
            )
          }
          isSaving={isSaving}
          onDiscard={() => {
            setEdited(null);
            setFailure("");
          }}
          onSave={() => void save()}
        />
      ) : null}
      <PlanLeaveGuard when={isChanged} isSaving={isSaving} />

      {groups ? (
        <EarningRuleDialog
          open={isRuleOpen}
          override={openRule === null ? null : (form.overrides[openRule] ?? null)}
          others={form.overrides.filter((_, index) => index !== openRule)}
          // A box that cannot be read just now is no place to start from.
          usual={Object.values(shares).some(Number.isNaN) ? saved.supplyEarningRule : shares}
          groups={groups}
          onOpenChange={setIsRuleOpen}
          onDone={keepRule}
        />
      ) : null}
      <ConfirmDialog
        open={isResetting}
        onOpenChange={setIsResetting}
        title="Go back to the usual rules?"
        description="Everything on this page goes back to how a new project starts: the rules for some items and the links to Tower Progress are taken out. Nothing is saved until you choose Save changes."
        confirmLabel="Use the usual rules"
        onConfirm={() => change(usualRules())}
      />
    </>
  );
}

/** A section's title, with what it is for behind an (i). */
function Heading({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-2">
      <h2 className="min-w-0 text-[15px] font-semibold tracking-tight sm:text-base">{title}</h2>
      <Tip about={title.toLowerCase()}>{children}</Tip>
      {action ? <div className="ml-auto">{action}</div> : null}
    </div>
  );
}

function LimitField({
  place,
  label,
  info,
  note,
  value,
  error,
  disabled,
  onChange,
}: {
  place: "spiRedBelow" | "cpiRedBelow";
  label: string;
  info: string;
  note: (limit: string) => string;
  value: string;
  error?: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <SettingsField
      id={`${FIELD}-${place}`}
      label={label}
      info={info}
      error={error}
      note={note(Number(value).toFixed(2))}
    >
      {(control) => (
        <Input
          {...control}
          inputMode="decimal"
          autoComplete="off"
          maxLength={4}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          disabled={disabled}
          className={cn("w-24 text-right tabular-nums", error && INVALID_CONTROL)}
        />
      )}
    </SettingsField>
  );
}

/* ── Risks ──────────────────────────────────────────────────────────────────────────────────── */

function RiskCard({
  form,
  problemAt,
  disabled,
  onChange,
}: {
  form: RulesForm;
  problemAt: (place: RulePlace) => string | undefined;
  disabled: boolean;
  onChange: (next: Partial<RulesForm>) => void;
}) {
  const wrong = wrongChances(form.chances);
  const chancesProblem = problemAt("chances");
  const criticalProblem = problemAt("riskCriticalScore");
  return (
    <section aria-label="What risks may cost" className={PLAN_CARD}>
      <Heading title="What risks may cost">
        A risk is scored 1 to 5 for how likely it is. Here each score is given its chance in percent. The Earned value page
        takes the cost of every open risk by its chance, and says what risks may add to the final cost.
      </Heading>
      <ol className="mt-1">
        {RISK_SCORES.map((score) => (
          <NumberRow
            key={score}
            id={`${FIELD}-chance-${score}`}
            label={`${score} – ${PROBABILITY_WORDS[score - 1]}`}
            value={form.chances[score]}
            onChange={(chance) => onChange({ chances: { ...form.chances, [score]: chance } })}
            isInvalid={wrong.includes(score)}
            disabled={disabled}
            after={<span className="w-4 shrink-0 text-sm text-muted-foreground">%</span>}
          />
        ))}
      </ol>
      {chancesProblem ? (
        <div role="alert" className="mt-1.5">
          <SettingsFieldError>{chancesProblem}</SettingsFieldError>
        </div>
      ) : null}
      <SettingsField
        id={`${FIELD}-riskCriticalScore`}
        label="Critical from a score of"
        info="A risk’s score is its probability times its impact, each from 1 to 5. The Earned value page says how many open risks are at this score or above. The colours of the risk register stay as they are."
        error={criticalProblem}
        note="Probability × impact, from 1 to 25"
        className="mt-3"
      >
        {(control) => (
          <Input
            {...control}
            inputMode="numeric"
            autoComplete="off"
            maxLength={2}
            value={form.riskCriticalScore}
            onChange={(event) => onChange({ riskCriticalScore: event.target.value })}
            disabled={disabled}
            className={cn("w-24 text-right tabular-nums", criticalProblem && INVALID_CONTROL)}
          />
        )}
      </SettingsField>
    </section>
  );
}

/* ── Rules for some items ───────────────────────────────────────────────────────────────────── */

function RulesForItems({
  rows,
  overrides,
  problems,
  hasBoq,
  canAdd,
  canEdit,
  onOpen,
  onChange,
}: {
  rows: OverrideRow[];
  overrides: readonly SupplyEarningOverride[];
  problems: readonly string[];
  /** The BOQ was read, so its scopes and categories can be offered. */
  hasBoq: boolean;
  canAdd: boolean;
  canEdit: boolean;
  onOpen: (index: number | null) => void;
  onChange: (overrides: SupplyEarningOverride[]) => void;
}) {
  const [announcement, setAnnouncement] = useState("");
  const any = (word: string) => <span className="text-muted-foreground">Any {word}</span>;

  const columns: Array<PmListColumn<OverrideRow>> = [
    // The heading of the card on a phone; the table has the two names in columns of their own.
    { header: "Rule for", cell: ({ override }) => overrideName(override), mobile: "title", className: "hidden" },
    { header: "Scope", cell: ({ override }) => override.scope2 ?? any("scope"), mobile: "omit" },
    {
      header: "Category",
      cell: ({ override }) => override.category1 ?? any("category"),
      mobile: "omit",
      className: "min-w-[9rem]",
    },
    {
      header: "BOQ lines",
      cell: ({ lines }) =>
        lines === undefined ? (
          "—"
        ) : lines === 0 ? (
          <span className="font-medium text-amber-700">None</span>
        ) : (
          lines.toLocaleString("en-IN")
        ),
      align: "right",
      className: FIGURES,
    },
    ...SUPPLY_EARNING_STAGES.map(
      (stage): PmListColumn<OverrideRow> => ({
        header: STAGE_COLUMNS[stage],
        cell: ({ override }) => override.rule[stage].toLocaleString("en-IN"),
        align: "right",
        className: FIGURES,
      }),
    ),
    ...(canEdit
      ? [
          {
            header: "Actions",
            cell: ({ index, override }: OverrideRow) => {
              const name = overrideName(override);
              return (
                <span className="flex w-full items-center justify-end gap-1">
                  {hasBoq ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="min-h-9"
                      aria-label={`Edit the rule for ${name}`}
                      onClick={() => onOpen(index)}
                    >
                      <Pencil className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      Edit
                    </Button>
                  ) : null}
                  {rows.length > 1 ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-9 w-9 text-muted-foreground"
                      disabled={index === 0}
                      aria-label={`Move the rule for ${name} up`}
                      title="Move up"
                      onClick={() => {
                        onChange(raiseOverride(overrides, index));
                        setAnnouncement(`The rule for ${name} is now ${index} of ${rows.length}.`);
                      }}
                    >
                      <ArrowUp className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-9 w-9 text-rose-700"
                    aria-label={`Take out the rule for ${name}`}
                    title="Take out"
                    onClick={() => {
                      onChange(overrides.filter((_, place) => place !== index));
                      setAnnouncement(`The rule for ${name} is taken out.`);
                    }}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </span>
              );
            },
            align: "right" as const,
            mobile: "footer" as const,
          },
        ]
      : []),
  ];

  const add =
    canEdit && canAdd ? (
      <Button type="button" variant="outline" onClick={() => onOpen(null)}>
        <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
        Add a rule
      </Button>
    ) : null;

  return (
    <section
      id={`${FIELD}-overrides`}
      tabIndex={-1}
      aria-label="Rules for some items"
      className="space-y-3 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Heading title="Rules for some items" action={rows.length ? add : null}>
        A transformer and a box of bolts need not earn alike. A rule gives the supply lines of one scope, one category or
        both their own shares. Of two rules for a line, the one naming both its scope and its category decides, and
        otherwise the one higher up. BOQ lines counts the lines a rule really decides.
      </Heading>
      {problems.map((problem) => (
        <SettingsFieldError key={problem}>{problem}</SettingsFieldError>
      ))}
      {hasBoq ? null : (
        <p role="alert" className="text-sm font-medium text-amber-700">
          The BOQ could not be read, so rules cannot be added or changed just now. Reload the page to try again.
        </p>
      )}
      <PmDataList<OverrideRow>
        rows={rows}
        columns={columns}
        dense
        rowClassName={({ problem, lines }) => (problem || lines === 0 ? "bg-amber-50/60" : undefined)}
        empty={
          <PmEmptyState
            icon={ListTree}
            title="No rules for single items"
            description={
              hasBoq && !canAdd
                ? "The BOQ has no supply line with a scope or a category yet."
                : "Every supply line earns by the shares above."
            }
            action={add}
          />
        }
      />
      <p className="sr-only" role="status">
        {announcement}
      </p>
    </section>
  );
}

/* ── Erection by tower ──────────────────────────────────────────────────────────────────────── */

function TowerLinks({
  rows,
  activities,
  disabled,
  onChange,
}: {
  /** `null` when the BOQ could not be read. */
  rows: TowerMeasureRow[] | null;
  activities: LoadedRules["activities"];
  disabled: boolean;
  /** An empty activity goes back to the JMC. */
  onChange: (groupKey: string, activity: string) => void;
}) {
  return (
    <section aria-label="Erection followed by tower" className={PLAN_CARD}>
      <Heading title="Erection followed by tower">
        Erection earns by the quantity certified in a JMC. Where Tower Progress follows the same work, choose its activity
        instead, and the work earns by the towers or spans done. Tower Progress itself is not changed.
      </Heading>
      {!rows ? (
        <p role="alert" className="mt-3 text-sm font-medium text-amber-700">
          The BOQ could not be read, so its erection lines are not known. Reload the page to try again.
        </p>
      ) : !rows.length ? (
        <p className="mt-3 text-sm text-muted-foreground">The BOQ has no erection lines.</p>
      ) : (
        <>
          {activities ? null : (
            <p role="alert" className="mt-3 text-sm font-medium text-amber-700">
              Tower Progress could not be read, so its activities cannot be chosen just now. Reload the page to try again.
            </p>
          )}
          <ul className="mt-1 divide-y divide-border/60">
            {rows.map((row, index) => (
              <TowerLink key={row.id} id={`${FIELD}-tower-${index}`} row={row} activities={activities} disabled={disabled} onChange={onChange} />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function TowerLink({
  id,
  row,
  activities,
  disabled,
  onChange,
}: {
  id: string;
  row: TowerMeasureRow;
  activities: LoadedRules["activities"];
  disabled: boolean;
  onChange: (groupKey: string, activity: string) => void;
}) {
  const isGone = row.lines === undefined;
  const choices = activities
    ? towerActivityChoices(activities, row.activity)
    : row.activity
      ? [{ value: row.activity, label: row.activity === ALL_TOWER_ACTIVITIES ? "Whole tower, every activity" : "A Tower Progress activity" }]
      : [];
  return (
    <li className="min-w-0 space-y-1.5 py-2.5 last:pb-0">
      <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
        <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3">
          <span id={`${id}-name`} className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]">
            {row.label}
          </span>
          {isGone ? null : (
            <span className="text-xs tabular-nums text-muted-foreground">
              {row.lines?.toLocaleString("en-IN")} BOQ {row.lines === 1 ? "line" : "lines"}
            </span>
          )}
        </span>
        {isGone ? (
          <Button
            type="button"
            variant="outline"
            className="shrink-0"
            disabled={disabled}
            aria-label={`Take out the link for ${row.label}`}
            onClick={() => onChange(row.id, "")}
          >
            <Trash2 className="mr-2 h-4 w-4" aria-hidden="true" />
            Take out
          </Button>
        ) : (
          <Select
            value={row.activity || BY_JMC}
            onValueChange={(value) => onChange(row.id, value === BY_JMC ? "" : value)}
            disabled={disabled || !activities}
          >
            <SelectTrigger
              id={id}
              aria-labelledby={`${id}-name ${id}`}
              aria-describedby={row.problem ? `${id}-problem` : undefined}
              className="w-full shrink-0 text-left sm:w-72"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={BY_JMC}>Quantity certified in a JMC</SelectItem>
              {choices.map((choice) => (
                <SelectItem key={choice.value} value={choice.value}>
                  {choice.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>
      {row.problem ? (
        <p id={`${id}-problem`} className="text-xs font-medium text-amber-700">
          {row.problem}
        </p>
      ) : null}
    </li>
  );
}
