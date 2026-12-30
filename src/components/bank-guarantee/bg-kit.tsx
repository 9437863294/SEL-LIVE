"use client";

/**
 * What every Bank Guarantee screen is built from: the module's settings, live; its records, loaded
 * one way; forms and registers that follow Field Control; and the loading, refused and export pieces.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  where,
} from "firebase/firestore";
import { Loader2, RefreshCw, ShieldAlert, TriangleAlert } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import {
  SearchSelect,
  type PickOption,
} from "@/components/bill-tracking/bt-pickers";
import type { ListColumn } from "@/components/shared/data-list";
import { InfoTip } from "@/components/shared/info-tip";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useAuthorization } from "@/hooks/useAuthorization";
import {
  BG_PERMISSION_MODULE,
  BG_SETTINGS_PATH,
  bgLabel,
  daysToBgDate,
  formatBgDate,
  type BankGuarantee,
} from "@/lib/bank-guarantee";
import {
  normaliseBGSettings,
  type BGSettings,
} from "@/lib/bank-guarantee-config";
import {
  bgColumnRules,
  bgFieldRule,
  type BGColumnRule,
  type BGColumnSettings,
  type BGFieldOverrides,
  type BGFieldRule,
  type BGFormKey,
  type BGListKey,
} from "@/lib/bank-guarantee-fields";
import type { BGActor } from "@/lib/bank-guarantee-service";
import { bgSettingsReference } from "@/lib/bank-guarantee-settings";
import { db } from "@/lib/firebase";
import { cn } from "@/lib/utils";

/* ── settings and the person ────────────────────────────────────────────────────────────────── */

const SettingsContext = createContext<{ settings: BGSettings; ready: boolean }>(
  { settings: normaliseBGSettings(undefined), ready: false },
);

/** Round the module's pages: a change saved in Settings reaches an open page at once. */
export function BGSettingsProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const organizationId = user?.organizationId || "default";
  const [stored, setStored] = useState<{
    settings: BGSettings;
    ready: boolean;
  }>(() => ({ settings: normaliseBGSettings(undefined), ready: false }));
  useEffect(() => {
    if (!user?.id) return;
    let active = true;
    const show = (data: unknown) => {
      if (active)
        setStored({
          settings: normaliseBGSettings(data, organizationId),
          ready: true,
        });
    };
    const stop = onSnapshot(
      bgSettingsReference(organizationId),
      (snapshot) => {
        if (snapshot.exists()) show(snapshot.data());
        else
          void getDoc(doc(db, ...BG_SETTINGS_PATH))
            .then((older) => show(older.data()))
            .catch(() => show(undefined));
      },
      () => show(undefined),
    );
    return () => {
      active = false;
      stop();
    };
  }, [organizationId, user?.id]);
  return (
    <SettingsContext.Provider value={stored}>
      {children}
    </SettingsContext.Provider>
  );
}
export const useBGSettings = () => useContext(SettingsContext);

/** The signed-in person as the module's actions need them, and what they may do. */
export function useBG() {
  const { user } = useAuth();
  const { can, isLoading } = useAuthorization();
  const { settings, ready } = useBGSettings();
  const organizationId = user?.organizationId || "default";
  const may = useCallback(
    (action: string, resource: string) =>
      can(action, `${BG_PERMISSION_MODULE}.${resource}`),
    [can],
  );
  const actor: BGActor = useMemo(
    () => ({
      userId: user?.id || "",
      userName: user?.name || "",
      role: user?.role || "",
      organizationId,
      organizationName: user?.organizationName || "",
    }),
    [organizationId, user?.id, user?.name, user?.organizationName, user?.role],
  );
  return {
    may,
    actor,
    settings,
    organizationId,
    // Adding directly passes over approval, so it has its own right. With approval off there is
    // nothing to pass over, and whoever may raise a request may add one.
    mayAddDirect:
      may("Add", "BG Register") ||
      (!settings.approvalRequired && may("Add", "BG Requests")),
    waiting: isLoading || !ready,
  };
}

/* ── records ────────────────────────────────────────────────────────────────────────────────── */

export type Row = Record<string, any> & { id: string };
/** The organization's own collections, or shared ones when the name is written "=projects". */
export function useBGRecords(names: readonly string[], enabled = true) {
  const { user } = useAuth();
  const { organizationId } = useBG();
  const everyone = user?.role === "Super Admin";
  const key = names.join("|");
  const [state, setState] = useState<{
    key: string;
    rows: Record<string, Row[]>;
    failed: boolean;
  }>({ key: "", rows: {}, failed: false });
  const [busy, setBusy] = useState(false);
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!enabled || !key) return;
    let active = true;
    const list = key.split("|");
    Promise.all(
      list.map((name) =>
        getDocs(
          name.startsWith("=")
            ? collection(db, name.slice(1))
            : everyone
              ? collection(db, name)
              : query(
                  collection(db, name),
                  where("organizationId", "==", organizationId),
                ),
        ),
      ),
    )
      .then((snapshots) => {
        if (!active) return;
        setState({
          key,
          failed: false,
          rows: Object.fromEntries(
            list.map((name, index) => [
              name.replace(/^=/, ""),
              snapshots[index].docs
                .map((entry) => ({ ...entry.data(), id: entry.id }) as Row)
                .filter((row) => !row.isDeleted),
            ]),
          ),
        });
      })
      .catch((error) => {
        console.error("[bank-guarantee]", error);
        if (active) setState((now) => ({ ...now, key, failed: true }));
      })
      .finally(() => active && setBusy(false));
    return () => {
      active = false;
    };
  }, [enabled, everyone, key, organizationId, round]);
  const reload = useCallback(() => {
    setBusy(true);
    setRound((now) => now + 1);
  }, []);
  const rows = useCallback(
    <T = Row,>(name: string) => (state.rows[name] ?? []) as T[],
    [state.rows],
  );
  return {
    rows,
    reload,
    busy,
    loading: enabled && state.key !== key,
    failed: state.failed,
  };
}

/* ── states of a page ───────────────────────────────────────────────────────────────────────── */

export const BGLoading = () => (
  <div className="flex min-h-[45vh] items-center justify-center" role="status">
    <Loader2 className="h-7 w-7 animate-spin text-indigo-600" />
    <span className="sr-only">Loading…</span>
  </div>
);
export const BGDenied = ({ what }: { what: string }) => (
  <Card>
    <CardHeader>
      <CardTitle>Access Denied</CardTitle>
    </CardHeader>
    <CardContent className="flex flex-col items-center gap-3 py-8 text-center">
      <ShieldAlert className="h-12 w-12 text-destructive" aria-hidden="true" />
      <p className="text-sm text-muted-foreground">
        You do not have permission to {what}.
      </p>
    </CardContent>
  </Card>
);
export const BGFailed = ({ onRetry }: { onRetry: () => void }) => (
  <div
    role="alert"
    className="flex flex-wrap items-center gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900"
  >
    <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
    <span className="min-w-0 flex-1">
      The records could not be loaded, so nothing is shown here.
    </span>
    <Button type="button" size="sm" variant="outline" onClick={onRetry}>
      Try again
    </Button>
  </div>
);
/**
 * For a TableCard round a DataList: on a phone the cards grow with the page instead of scrolling in
 * a box of their own, and from sm up the heading row stays pinned.
 */
export const BG_LIST =
  "max-sm:[&_.table-card-body]:max-h-none [&_[data-slot=data-list-table]]:overflow-visible [&_[data-slot=table-container]]:overflow-visible";
export type KeyedColumn<T> = ListColumn<T> & { key: string };
/**
 * A register's columns as Field Control has them: which, in what order, under what name. A column it
 * does not list (what the row is acted on with) stays last.
 */
export const arrangeColumns = <T,>(
  settings: BGColumnSettings,
  list: BGListKey,
  columns: KeyedColumn<T>[],
): ListColumn<T>[] =>
  columnsByRule(
    bgColumnRules(settings, list),
    Boolean(settings[list]),
    columns,
  );
export function columnsByRule<T>(
  known: BGColumnRule[],
  /** Somebody has set this register's columns. */
  chosen: boolean,
  columns: KeyedColumn<T>[],
): ListColumn<T>[] {
  return [
    ...known.flatMap((rule) => {
      const column = columns.find((entry) => entry.key === rule.key);
      if (!rule.visible || !column) return [];
      return [
        {
          ...column,
          header: rule.label,
          // Somebody chose these columns, so none is left out for a narrower screen.
          className: chosen
            ? column.className?.replace(/hidden \S+:table-cell/g, "")
            : column.className,
        },
      ];
    }),
    ...columns.filter((entry) => !known.some((rule) => rule.key === entry.key)),
  ];
}
/** For the column a row is acted on in: it stays in sight when the table is wider than the screen. */
export const BG_PINNED = "sm:sticky sm:right-0 sm:z-[1] sm:border-l sm:bg-card";
/** Something the person should know before going on. */
export const BGNotice = ({ children }: { children: ReactNode }) => (
  <p
    role="status"
    className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900"
  >
    {children}
  </p>
);
export const RefreshButton = ({
  onClick,
  busy,
}: {
  onClick: () => void;
  busy?: boolean;
}) => (
  <Button
    variant="outline"
    size="icon"
    aria-label="Refresh"
    disabled={busy}
    onClick={onClick}
  >
    <RefreshCw className={cn("h-4 w-4", busy && "animate-spin")} />
  </Button>
);
export const DaysLeft = ({ date }: { date: unknown }) => {
  const days = daysToBgDate(date);
  if (days === null) return <>-</>;
  return (
    <span
      className={cn(
        "whitespace-nowrap font-medium tabular-nums",
        days < 0
          ? "text-rose-700"
          : days <= 30
            ? "text-amber-700"
            : "text-foreground",
      )}
    >
      {days < 0 ? `${-days} over` : days === 0 ? "Today" : days}
    </span>
  );
};
/** A status of the module in its colour. The shared badge reads “Claim Period Active” as good news. */
export const BGStatus = ({ status }: { status: unknown }) => {
  const value = String(status || "");
  if (!value) return <>-</>;
  return (
    <StatusBadge
      status={value}
      tone={
        value === "CLAIM_PERIOD_ACTIVE"
          ? "warning"
          : /^(EXPIRED|INVOKED|INVOCATION_NOTICE_RECEIVED|FULLY_INVOKED)$/.test(
                value,
              )
            ? "danger"
            : undefined
      }
    >
      {bgLabel(value)}
    </StatusBadge>
  );
};
export const DateText = ({ date }: { date: unknown }) => (
  <span className="whitespace-nowrap tabular-nums">{formatBgDate(date)}</span>
);

/* ── forms ──────────────────────────────────────────────────────────────────────────────────── */

export function FormSection({
  title,
  tip,
  children,
}: {
  title: string;
  tip?: string;
  children: ReactNode;
}) {
  return (
    <Card>
      <CardHeader className="pb-4">
        <div className="flex items-center gap-1.5">
          <CardTitle>{title}</CardTitle>
          {tip && <InfoTip label={`About “${title}”`}>{tip}</InfoTip>}
        </div>
      </CardHeader>
      <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {children}
      </CardContent>
    </Card>
  );
}

export function FormField({
  id,
  label,
  required,
  tip,
  wide,
  children,
}: {
  id: string;
  label: string;
  required?: boolean;
  tip?: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={cn("min-w-0 space-y-1.5", wide && "col-span-full")}>
      <div className="flex items-center gap-1.5">
        <Label htmlFor={id} className="text-xs font-medium">
          {label}
          {required && (
            <span className="ml-0.5 text-rose-500" aria-hidden="true">
              *
            </span>
          )}
        </Label>
        {tip && <InfoTip label={`About “${label}”`}>{tip}</InfoTip>}
      </div>
      {children}
    </div>
  );
}

type FieldLook = {
  tip?: string;
  wide?: boolean;
  disabled?: boolean;
  /** Shown under the field: a warning or a figure worked out from it. */
  note?: ReactNode;
};
/** For a field that moves others along with it. */
type Reacts<V> = { onSet?: (value: V) => void };
export type ChoiceList = ReadonlyArray<{ value: string; label: string }>;
export const choices = (values: readonly string[]): ChoiceList =>
  values.map((value) => ({ value, label: bgLabel(value) }));
/** What is chosen now stays in the list, though it has since been taken out of the settings. */
export const withCurrent = (values: readonly string[], current?: string) =>
  current && !values.includes(current) ? [current, ...values] : values;

/** The fields of one Bank Guarantee form. */
export const bgFields = <T extends object>(
  form: BGFormKey,
  overrides: BGFieldOverrides,
  values: T,
  change: (changes: Partial<T>) => void,
  free?: readonly string[],
) =>
  controlledFields(
    `bg-${form}`,
    (key) => bgFieldRule(overrides, form, key),
    values,
    change,
    free,
  );

/**
 * The fields of one form, each shown, required and named as Field Control says. Every control
 * is tied to its label. A hidden field gives nothing.
 */
export function controlledFields<T extends object>(
  /** Starts every control's id. */
  name: string,
  ruleOf: (key: string) => BGFieldRule,
  values: T,
  change: (changes: Partial<T>) => void,
  /** When given, only these can be changed; the rest are shown as they are. */
  free?: readonly string[],
) {
  type Key = Extract<keyof T, string>;
  const shut = (key: Key, look: FieldLook) =>
    look.disabled || Boolean(free && !free.includes(key));
  const wrap = (
    key: Key,
    { tip, wide, note }: FieldLook,
    control: (id: string, required: boolean) => ReactNode,
  ) => {
    const rule = ruleOf(key);
    if (!rule.visible) return null;
    const id = `${name}-${key}`;
    return (
      <FormField
        key={key}
        id={id}
        label={rule.label}
        required={rule.required}
        tip={tip}
        wide={wide}
      >
        {control(id, rule.required)}
        {note}
      </FormField>
    );
  };
  const put = (key: Key, value: unknown) =>
    change({ [key]: value } as Partial<T>);
  const get = (key: Key) => values[key] as unknown;
  return {
    shown: (key: Key) => ruleOf(key).visible,
    text: (key: Key, look: FieldLook = {}) =>
      wrap(key, look, (id, required) => (
        <Input
          id={id}
          aria-required={required}
          disabled={shut(key, look)}
          value={String(get(key) ?? "")}
          onChange={(event) => put(key, event.target.value)}
        />
      )),
    area: (key: Key, look: FieldLook = {}) =>
      wrap(key, { wide: true, ...look }, (id, required) => (
        <Textarea
          id={id}
          aria-required={required}
          disabled={shut(key, look)}
          value={String(get(key) ?? "")}
          onChange={(event) => put(key, event.target.value)}
        />
      )),
    number: (
      key: Key,
      look: FieldLook & Reacts<number> & { step?: string } = {},
    ) =>
      wrap(key, look, (id, required) => (
        <Input
          id={id}
          type="number"
          inputMode="decimal"
          min="0"
          step={look.step ?? "any"}
          aria-required={required}
          disabled={shut(key, look)}
          value={(get(key) as number) || ""}
          onChange={(event) => {
            const value = Number(event.target.value);
            if (look.onSet) look.onSet(value);
            else put(key, value);
          }}
        />
      )),
    date: (key: Key, look: FieldLook & Reacts<string> = {}) =>
      wrap(key, look, (id, required) => (
        <Input
          id={id}
          type="date"
          aria-required={required}
          disabled={shut(key, look)}
          value={String(get(key) ?? "")}
          onChange={(event) =>
            look.onSet
              ? look.onSet(event.target.value)
              : put(key, event.target.value)
          }
        />
      )),
    select: (
      key: Key,
      options: ChoiceList,
      look: FieldLook & {
        /** A first choice that leaves it empty. */
        empty?: string;
        onPick?: (value: string) => void;
      } = {},
    ) =>
      wrap(key, look, (id, required) => (
        <Select
          value={String(get(key) || (look.empty ? "none" : ""))}
          disabled={shut(key, look)}
          onValueChange={(value) => {
            const next = value === "none" ? "" : value;
            if (look.onPick) look.onPick(next);
            else put(key, next);
          }}
        >
          <SelectTrigger
            id={id}
            aria-required={required}
            className="text-left [&>span]:truncate"
          >
            <SelectValue placeholder="Choose" />
          </SelectTrigger>
          <SelectContent>
            {look.empty && <SelectItem value="none">{look.empty}</SelectItem>}
            {options.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )),
    search: (
      key: Key,
      options: readonly PickOption[],
      look: FieldLook & {
        empty?: string;
        find?: string;
        onPick?: (value: string) => void;
      } = {},
    ) =>
      wrap(key, look, (id) => (
        <SearchSelect
          id={id}
          value={String(get(key) || "")}
          disabled={shut(key, look)}
          onChange={(value) =>
            look.onPick ? look.onPick(value) : put(key, value)
          }
          options={options}
          emptyLabel={look.empty}
          placeholder="Choose"
          searchPlaceholder={look.find}
        />
      )),
    toggle: (key: Key, look: FieldLook = {}) => {
      const rule = ruleOf(key);
      if (!rule.visible) return null;
      const id = `${name}-${key}`;
      return (
        <div
          key={key}
          className="flex min-h-[2.5rem] min-w-0 items-center justify-between gap-3 self-end rounded-md border px-3 py-2"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <Label htmlFor={id} className="text-sm font-normal">
              {rule.label}
            </Label>
            {look.tip && (
              <InfoTip label={`About “${rule.label}”`}>{look.tip}</InfoTip>
            )}
          </span>
          <Switch
            id={id}
            checked={Boolean(get(key))}
            disabled={shut(key, look)}
            onCheckedChange={(value) => put(key, value)}
          />
        </div>
      );
    },
    /** A figure worked out from the others: not a field, so always shown. */
    worked: (label: string, value: string, tip?: string) => (
      <div key={label} className="min-w-0 space-y-1.5">
        <div className="flex items-center gap-1.5">
          <p className="text-xs font-medium">{label}</p>
          {tip && <InfoTip label={`About “${label}”`}>{tip}</InfoTip>}
        </div>
        <p className="flex h-[var(--control-h,2.5rem)] items-center truncate rounded-md border bg-muted px-3 text-sm font-medium tabular-nums">
          {value || "-"}
        </p>
      </div>
    ),
  };
}

/** What one unit of a foreign currency is worth in the base one. Shown only when it is needed. */
export const ExchangeRate = ({
  form,
  currency,
  base,
  value,
  onChange,
}: {
  form: BGFormKey;
  currency: string;
  base: string;
  value: number;
  onChange: (value: number) => void;
}) =>
  currency === base ? null : (
    <FormField
      id={`bg-${form}-exchangeRate`}
      label={`${base} for one ${currency}`}
      required
    >
      <Input
        id={`bg-${form}-exchangeRate`}
        type="number"
        inputMode="decimal"
        min="0"
        step="any"
        value={value || ""}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </FormField>
  );

export const bgOptions = (
  guarantees: ReadonlyArray<
    Pick<
      BankGuarantee,
      "id" | "bankBgNumber" | "beneficiaryName" | "projectName" | "bankName"
    >
  >,
): PickOption[] =>
  guarantees.map((bg) => ({
    value: bg.id,
    label: `${bg.bankBgNumber} · ${bg.beneficiaryName}`,
    detail: bg.projectName,
    keywords: [bg.bankName],
  }));

/* ── export ─────────────────────────────────────────────────────────────────────────────────── */

export interface Sheet {
  name: string;
  columns: ReadonlyArray<readonly [key: string, header: string]>;
  rows: ReadonlyArray<Record<string, unknown>>;
}
/** One workbook, a sheet for each list. The writer is only loaded when somebody exports. */
export async function downloadSheets(fileName: string, sheets: Sheet[]) {
  const ExcelJS = (await import("exceljs")).default;
  const workbook = new ExcelJS.Workbook();
  for (const { name, columns, rows } of sheets) {
    const sheet = workbook.addWorksheet(name.slice(0, 31));
    sheet.columns = columns.map(([key, header]) => ({
      key,
      header,
      width: Math.max(14, header.length + 6),
    }));
    rows.forEach((row) => sheet.addRow(row));
    sheet.getRow(1).font = { bold: true };
    sheet.views = [{ state: "frozen", ySplit: 1 }];
  }
  const url = URL.createObjectURL(
    new Blob([await workbook.xlsx.writeBuffer()]),
  );
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${fileName}.xlsx`;
  anchor.click();
  URL.revokeObjectURL(url);
}
