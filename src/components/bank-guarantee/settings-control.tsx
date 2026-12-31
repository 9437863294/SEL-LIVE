"use client";

/**
 * Field Control: the fields of every form, the columns of every register, and the parts of the
 * dashboard. Data Control: which dates are taken, what may still be changed, what a request may ask for, how the registers open,
 * the checks along the way, the starting values, and which notices go out.
 */

import { useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Lock, RotateCcw } from "lucide-react";
import { FormField } from "@/components/bank-guarantee/bg-kit";
import {
  Block,
  SettingsPage,
  SwitchRow,
  useBGDraft,
} from "@/components/bank-guarantee/settings-parts";
import { InfoTip } from "@/components/shared/info-tip";
import { TableCard } from "@/components/shared/table-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatBgCurrency } from "@/lib/bank-guarantee";
import {
  BG_CHECKS,
  BG_NOTICES,
  type BGCheckKey,
  type BGDataControl,
} from "@/lib/bank-guarantee-config";
import {
  BG_DASHBOARD_PARTS,
  BG_FORMS,
  BG_LISTS,
  columnRulesOf,
  fieldRuleOf,
  trimBGFields,
  trimColumnsOf,
  trimFieldsOf,
  type BGColumnDef,
  type BGColumnRule,
  type BGFieldDef,
  type BGFieldRule,
  type BGFormKey,
  type BGListKey,
  type OwnFields,
  type SavedColumns,
} from "@/lib/bank-guarantee-fields";
import { cn } from "@/lib/utils";

/** A few choices side by side, one of them on. */
export function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<readonly [value: T, label: string]>;
  onChange: (value: T) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="inline-flex shrink-0 gap-0.5 rounded-lg bg-muted p-0.5"
    >
      {options.map(([option, text]) => (
        <button
          key={option}
          type="button"
          role="radio"
          aria-checked={option === value}
          className={cn(
            "rounded-md px-3 py-1.5 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
            option === value
              ? "bg-card text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground",
          )}
          onClick={() => onChange(option)}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

/* ── Field Control ──────────────────────────────────────────────────────────────────────────── */

const STATES = [
  ["required", "Required"],
  ["optional", "Optional"],
  ["hidden", "Hidden"],
] as const;
type FieldState = (typeof STATES)[number][0];
const stateOf = (rule: BGFieldRule): FieldState =>
  !rule.visible ? "hidden" : rule.required ? "required" : "optional";

const FIELDS = ["fields", "columns"] as const;
export function FieldControlSettings() {
  const { draft, stored, change } = useBGDraft(FIELDS);
  const tidy = trimBGFields(draft.fields);
  return (
    <SettingsPage
      title="Field Control"
      draft={{ fields: tidy, columns: draft.columns }}
      dirty={
        JSON.stringify(tidy) !== JSON.stringify(trimBGFields(stored.fields)) ||
        JSON.stringify(draft.columns) !== JSON.stringify(stored.columns)
      }
    >
      <FieldControlEditor<BGFormKey, BGListKey>
        forms={BG_FORMS}
        lists={BG_LISTS}
        fields={draft.fields}
        columns={draft.columns}
        onChange={change}
        dashboard={
          <ListEditor<"dashboard">
            lists={BG_DASHBOARD_PARTS}
            noun="part"
            columns={draft.columns}
            onChange={(columns) => change({ columns })}
          />
        }
      />
    </SettingsPage>
  );
}
type Forms<F extends string> = Record<F, { title: string; fields: BGFieldDef[] }>;
type Lists<L extends string> = Record<
  L,
  { title: string; columns: BGColumnDef[] }
>;
type OwnForms<F extends string> = Partial<Record<F, OwnFields>>;
type OwnLists<L extends string> = Partial<Record<L, SavedColumns>>;
/** The fields of a module's forms and the columns of its registers, one form or register at a time. */
export function FieldControlEditor<F extends string, L extends string>({
  forms,
  lists,
  fields,
  columns,
  onChange: change,
  dashboard,
}: {
  forms: Forms<F>;
  lists: Lists<L>;
  fields: OwnForms<F>;
  columns: OwnLists<L>;
  onChange: (changes: {
    fields?: OwnForms<F>;
    columns?: OwnLists<L>;
  }) => void;
  /** A module whose dashboard is made of parts chooses them on a tab of its own. */
  dashboard?: ReactNode;
}) {
  const [form, setForm] = useState(() => Object.keys(forms)[0] as F);
  const tidy = trimFieldsOf(forms, fields);
  const setField = (key: string, changes: Partial<BGFieldRule>) =>
    change({
      fields: {
        ...fields,
        [form]: {
          ...fields[form],
          [key]: { ...fields[form]?.[key], ...changes },
        },
      } as OwnForms<F>,
    });
  const about = forms[form];
  const rules = about.fields.map((field) =>
    fieldRuleOf(about.fields, fields[form], field.key),
  );

  return (
    <Tabs defaultValue="fields" className="space-y-4">
      <TabsList>
        <TabsTrigger value="fields">Form fields</TabsTrigger>
        <TabsTrigger value="columns">Register columns</TabsTrigger>
        {dashboard && <TabsTrigger value="dashboard">Dashboard</TabsTrigger>}
      </TabsList>
      <TabsContent value="fields">
        <TableCard
          title={about.title}
          scroll="natural"
          description={`${rules.filter((rule) => rule.visible).length} of ${rules.length} fields shown, ${rules.filter((rule) => rule.required).length} required`}
          actions={
            <Picker
              label="Form"
              value={form}
              options={forms}
              onChange={setForm}
              untouched={!tidy[form]}
              onReset={() => {
                const { [form]: _gone, ...rest } = fields;
                change({ fields: rest as OwnForms<F> });
              }}
            />
          }
        >
          <ul className="divide-y">
            {about.fields.map((field, index) => (
              <li
                key={field.key}
                className="flex flex-col gap-2 px-4 py-2.5 sm:flex-row sm:items-center sm:gap-4 sm:px-5"
              >
                <Input
                  aria-label={`Name of ${field.label}`}
                  className="h-9 sm:max-w-xs"
                  placeholder={field.label}
                  value={
                    fields[form]?.[field.key]?.label ?? field.label
                  }
                  onChange={(event) =>
                    setField(field.key, { label: event.target.value })
                  }
                />
                <span className="hidden min-w-0 flex-1 truncate text-xs text-muted-foreground sm:block">
                  {rules[index].label !== field.label
                    ? `Was “${field.label}”`
                    : ""}
                </span>
                {field.locked ? (
                  <Locked>Always required</Locked>
                ) : (
                  <Choice
                    label={field.label}
                    value={stateOf(rules[index])}
                    options={STATES}
                    onChange={(state) =>
                      setField(field.key, {
                        visible: state !== "hidden",
                        required: state === "required",
                      })
                    }
                  />
                )}
              </li>
            ))}
          </ul>
        </TableCard>
      </TabsContent>
      <TabsContent value="columns">
        <ListEditor
          lists={lists}
          columns={columns}
          onChange={(next) => change({ columns: next })}
        />
      </TabsContent>
      {dashboard && <TabsContent value="dashboard">{dashboard}</TabsContent>}
    </Tabs>
  );
}

/** Which form or register is being set, when there is more than one, and back to the standard. */
function Picker<T extends string>({
  label,
  value,
  options,
  onChange,
  untouched,
  onReset,
}: {
  label: string;
  value: T;
  options: Record<T, { title: string }>;
  onChange: (value: T) => void;
  untouched: boolean;
  onReset: () => void;
}) {
  const keys = Object.keys(options) as T[];
  return (
    <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
      {keys.length > 1 && (
        <Select value={value} onValueChange={(next) => onChange(next as T)}>
          <SelectTrigger aria-label={label} className="w-full sm:w-64">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {keys.map((key) => (
              <SelectItem key={key} value={key}>
                {options[key].title}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <Button
        type="button"
        variant="outline"
        disabled={untouched}
        onClick={onReset}
      >
        <RotateCcw className="mr-2 h-4 w-4" />
        Reset
      </Button>
    </div>
  );
}

/** The columns of a register, or the parts of a dashboard: which, in what order, under what name. */
export function ListEditor<L extends string>({
  lists,
  columns: chosen,
  onChange,
  noun = "column",
}: {
  lists: Lists<L>;
  columns: OwnLists<L>;
  onChange: (columns: OwnLists<L>) => void;
  noun?: string;
}) {
  const [list, setList] = useState(() => Object.keys(lists)[0] as L);
  // Kept as it is typed, spaces and all, and tidied only for saving.
  const [names, setNames] = useState<Record<string, string>>({});
  const defs = lists[list].columns;
  const columns = columnRulesOf(defs, chosen[list]);
  const setColumns = (rows: BGColumnRule[]) => {
    const { [list]: _was, ...rest } = chosen;
    const kept = trimColumnsOf(defs, rows);
    onChange((kept ? { ...rest, [list]: kept } : rest) as OwnLists<L>);
  };
  const patchColumn = (key: string, changes: Partial<BGColumnRule>) =>
    setColumns(
      columns.map((row) => (row.key === key ? { ...row, ...changes } : row)),
    );
  const move = (index: number, by: -1 | 1) => {
    const next = [...columns];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    setColumns(next);
  };
  return (
    <TableCard
      title={lists[list].title}
      scroll="natural"
      description={`${columns.filter((row) => row.visible).length} of ${columns.length} ${noun}s shown, in this order`}
      actions={
        <Picker
          label="Register"
          value={list}
          options={lists}
          onChange={setList}
          untouched={!chosen[list]}
          onReset={() => {
            const { [list]: _gone, ...rest } = chosen;
            setNames({});
            onChange(rest as OwnLists<L>);
          }}
        />
      }
    >
      <ol className="divide-y">
        {columns.map((row, index) => {
          const def = defs.find((entry) => entry.key === row.key)!;
          const id = `${list}-${row.key}`;
          return (
            <li
              key={row.key}
              className="flex flex-wrap items-center gap-2 px-4 py-2.5 sm:flex-nowrap sm:gap-4 sm:px-5"
            >
              <span className="flex shrink-0 gap-0.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8"
                  aria-label={`Move ${row.label} earlier`}
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                >
                  <ArrowUp className="h-4 w-4" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8"
                  aria-label={`Move ${row.label} later`}
                  disabled={index === columns.length - 1}
                  onClick={() => move(index, 1)}
                >
                  <ArrowDown className="h-4 w-4" />
                </Button>
              </span>
              <Input
                aria-label={`Name of ${def.label}`}
                className="h-9 min-w-0 flex-1 sm:max-w-xs"
                placeholder={def.label}
                value={names[id] ?? row.label}
                onChange={(event) => {
                  const label = event.target.value;
                  setNames((now) => ({ ...now, [id]: label }));
                  patchColumn(row.key, { label });
                }}
              />
              <span className="hidden min-w-0 flex-1 truncate text-xs text-muted-foreground sm:block">
                {row.label !== def.label ? `Was “${def.label}”` : ""}
              </span>
              {def.locked ? (
                <Locked>Always shown</Locked>
              ) : (
                <Switch
                  aria-label={`Show ${def.label}`}
                  checked={row.visible}
                  onCheckedChange={(visible) =>
                    patchColumn(row.key, { visible })
                  }
                />
              )}
            </li>
          );
        })}
      </ol>
    </TableCard>
  );
}
const Locked = ({ children }: { children: ReactNode }) => (
  <span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
    {children}
  </span>
);

/* ── Data Control ───────────────────────────────────────────────────────────────────────────── */

/** One rule with its control at the end of the line. */
export const Line = ({
  label,
  tip,
  children,
}: {
  label: string;
  tip?: string;
  children: ReactNode;
}) => (
  <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-md border px-3 py-2">
    <span className="flex min-w-0 items-center gap-1.5 text-sm">
      {label}
      {tip && <InfoTip label={`About “${label}”`}>{tip}</InfoTip>}
    </span>
    {children}
  </div>
);
export const Amount = ({
  label,
  value,
  onChange,
  unit,
  placeholder,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  unit?: string;
  placeholder?: string;
}) => (
  <span className="flex items-center gap-2 text-sm text-muted-foreground">
    <Input
      type="number"
      min="0"
      aria-label={label}
      placeholder={placeholder}
      className="h-9 w-36 text-right"
      value={value || (placeholder ? "" : 0)}
      onChange={(event) => onChange(Math.max(0, Number(event.target.value)))}
    />
    {/* “Any time days” says nothing: the unit waits for a number. */}
    {value > 0 || !placeholder ? unit : null}
  </span>
);
const NUMBERS = [
  [
    "defaultClaimPeriodDays",
    "Claim period (days)",
    "What a new request starts with.",
  ],
  ["defaultBgPercentage", "Required BG %", "What a new request starts with."],
  ["defaultMarginPercentage", "Margin %", "What a new request starts with."],
  [
    "reservationExpiryDays",
    "Hold a bank limit for (days)",
    "An approved request holds its bank limit this long. If it is not issued by then, the daily check gives the limit back.",
  ],
  [
    "extensionDueDays",
    "Extension is due before expiry (days)",
    "A live BG this close to its expiry reads Extension Due.",
  ],
] as const;
const DATA = [
  "data",
  "referencePrefix",
  "baseCurrency",
  ...NUMBERS.map(([key]) => key),
  ...BG_CHECKS.map(([key]) => key),
] as const;

export function DataControlSettings() {
  const { draft, dirty, change } = useBGDraft(DATA);
  const { data } = draft;
  const set = (changes: Partial<BGDataControl>) =>
    change({ data: { ...data, ...changes } });
  const { dateWindow } = data;
  const setWindow = (changes: Partial<typeof dateWindow>) =>
    set({ dateWindow: { ...dateWindow, ...changes } });
  const inBase = (value: number) =>
    value > 0 ? formatBgCurrency(value, draft.baseCurrency) : undefined;
  return (
    <SettingsPage
      title="Data Control"
      draft={draft}
      dirty={dirty}
      problem={
        !draft.referencePrefix.trim()
          ? "Enter a reference prefix."
          : !/^[A-Z]{3}$/.test(draft.baseCurrency)
            ? "The main currency is three letters, such as INR."
            : null
      }
    >
      <Block
        title="Entry dates"
        tip="Held to these: the issue date when a request is issued, the date a claim was received, and the date an original moved."
      >
        <SwitchRow
          id="bg-window"
          label="Limit how old or how far ahead a date may be"
          checked={dateWindow.enabled}
          onChange={(enabled) => setWindow({ enabled })}
        />
        {dateWindow.enabled && (
          <>
            <Line label="Days back">
              <Amount
                label="Days back"
                value={dateWindow.backDays}
                unit={dateWindow.backDays ? "days" : "today only"}
                onChange={(backDays) => setWindow({ backDays })}
              />
            </Line>
            <Line label="Days ahead">
              <Amount
                label="Days ahead"
                value={dateWindow.aheadDays}
                unit={dateWindow.aheadDays ? "days" : "not after today"}
                onChange={(aheadDays) => setWindow({ aheadDays })}
              />
            </Line>
            <SwitchRow
              id="bg-window-direct"
              label="Also for a BG added directly to the register"
              tip="Leave it off while older BGs are being entered."
              checked={dateWindow.applyToDirect}
              onChange={(applyToDirect) => setWindow({ applyToDirect })}
            />
            <SwitchRow
              id="bg-window-import"
              label="Also for an import from Excel"
              checked={dateWindow.applyToImport}
              onChange={(applyToImport) => setWindow({ applyToImport })}
            />
          </>
        )}
      </Block>
      <Block
        title="Editing and deleting"
        tip="These say what is possible. Who may do it is the BG Register › Edit and Delete rights."
      >
        <SwitchRow
          id="bg-edit-direct"
          label="A BG added directly can be corrected"
          tip="In everything, until an extension, claim, amendment or cancellation is recorded on it; after that only in its number, purpose, contract and remarks. The bank limit and margin follow."
          checked={data.allowEditDirect}
          onChange={(allowEditDirect) => set({ allowEditDirect })}
        />
        <SwitchRow
          id="bg-edit-issued"
          label="A BG issued from a request can be corrected"
          tip="Only in its number, purpose, contract and remarks. Its amount, dates and parties were approved."
          checked={data.allowEditIssued}
          onChange={(allowEditIssued) => set({ allowEditIssued })}
        />
        <SwitchRow
          id="bg-delete-direct"
          label="A BG added directly can be deleted"
          tip="Only while nothing has been recorded on it. All it held is given back, and the history keeps who deleted it and why."
          checked={data.allowDeleteDirect}
          onChange={(allowDeleteDirect) => set({ allowDeleteDirect })}
        />
        <Line
          label="Only within"
          tip="Counted from the day the BG was added. Empty: at any time."
        >
          <Amount
            label="Only within (days)"
            value={data.changeWithinDays}
            placeholder="Any time"
            unit="days"
            onChange={(changeWithinDays) => set({ changeWithinDays })}
          />
        </Line>
      </Block>
      <Block title="Entry rules">
        <Line
          label="Largest BG that can be requested"
          tip="In the main currency. Empty: no limit."
        >
          <Amount
            label="Largest BG that can be requested"
            value={data.maxRequestAmount}
            placeholder="No limit"
            unit={inBase(data.maxRequestAmount)}
            onChange={(maxRequestAmount) => set({ maxRequestAmount })}
          />
        </Line>
        <Line
          label="The same amount asked for again"
          tip="For the same project and beneficiary. Warn asks before it is submitted; Stop refuses it."
        >
          <Choice
            label="The same amount asked for again"
            value={data.sameRequest}
            options={[
              ["off", "Off"],
              ["warn", "Warn"],
              ["stop", "Stop"],
            ]}
            onChange={(sameRequest) => set({ sameRequest })}
          />
        </Line>
        {data.sameRequest !== "off" && (
          <Line label="Look back for it">
            <Amount
              label="Look back (days)"
              value={data.sameRequestDays}
              unit="days"
              onChange={(sameRequestDays) => set({ sameRequestDays })}
            />
          </Line>
        )}
      </Block>
      <Block title="Checks along the way">
        <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
          {BG_CHECKS.map(([key, label, tip]) => (
            <SwitchRow
              key={key}
              id={`bg-check-${key}`}
              label={label}
              tip={tip}
              checked={draft[key]}
              onChange={(value) =>
                change({ [key]: value } as Partial<Record<BGCheckKey, boolean>>)
              }
            />
          ))}
        </div>
      </Block>
      <Block title="Registers and import">
        <Line label="The BG Register opens on">
          <Choice
            label="The BG Register opens on"
            value={data.registerShows}
            options={[
              ["all", "All BGs"],
              ["live", "Live BGs"],
            ]}
            onChange={(registerShows) => set({ registerShows })}
          />
        </Line>
        <Line label="First in the register">
          <Choice
            label="First in the register"
            value={data.registerOrder}
            options={[
              ["issued", "Newest"],
              ["expiry", "Expiring first"],
              ["amount", "Largest"],
            ]}
            onChange={(registerOrder) => set({ registerOrder })}
          />
        </Line>
        <Line
          label="Mark large BGs"
          tip="BGs of this amount and more stand out in the register. Empty: none."
        >
          <Amount
            label="Mark large BGs"
            value={data.highValueAmount}
            placeholder="None"
            unit={inBase(data.highValueAmount)}
            onChange={(highValueAmount) => set({ highValueAmount })}
          />
        </Line>
        <Line label="The expiry calendar opens on" tip="Empty: every live BG.">
          <Amount
            label="The expiry calendar opens on (days)"
            value={data.calendarWithinDays}
            placeholder="All live BGs"
            unit="days ahead"
            onChange={(calendarWithinDays) => set({ calendarWithinDays })}
          />
        </Line>
        <SwitchRow
          id="bg-import-limits"
          label="An import starts with “the bank limits already count these BGs” on"
          checked={data.importLimitsCounted}
          onChange={(importLimitsCounted) => set({ importLimitsCounted })}
        />
      </Block>
      <Block title="Numbering and starting values">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <FormField
            id="bg-prefix"
            label="Reference prefix"
            tip="The start of every reference: BG/SEL/2026-27/00001. Those already given stay as they are."
          >
            <Input
              id="bg-prefix"
              value={draft.referencePrefix}
              onChange={(event) =>
                change({ referencePrefix: event.target.value.toUpperCase() })
              }
            />
          </FormField>
          <FormField
            id="bg-base"
            label="Main currency"
            tip="Totals, limits and approval amounts are in this currency. A BG in another one needs an exchange rate."
          >
            <Input
              id="bg-base"
              maxLength={3}
              value={draft.baseCurrency}
              onChange={(event) =>
                change({ baseCurrency: event.target.value.toUpperCase() })
              }
            />
          </FormField>
          {NUMBERS.map(([key, label, tip]) => (
            <FormField key={key} id={`bg-${key}`} label={label} tip={tip}>
              <Input
                id={`bg-${key}`}
                type="number"
                min="0"
                value={draft[key]}
                onChange={(event) =>
                  change({ [key]: Math.max(0, Number(event.target.value)) })
                }
              />
            </FormField>
          ))}
        </div>
      </Block>
      <Block
        title="Notices"
        tip="Sent to the bell as something happens. The person who did it is not told. The daily expiry reminders are under Reminders."
      >
        {BG_NOTICES.map(([key, label, to]) => (
          <SwitchRow
            key={key}
            id={`bg-notice-${key}`}
            label={label}
            tip={`Told: ${to.charAt(0).toLowerCase()}${to.slice(1)}.`}
            checked={data.notices[key]}
            onChange={(on) => set({ notices: { ...data.notices, [key]: on } })}
          />
        ))}
      </Block>
    </SettingsPage>
  );
}
