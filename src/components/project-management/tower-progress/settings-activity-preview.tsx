"use client";

/**
 * Settings › Activities › one activity — the form preview beside the settings, from the user's
 * compact tabular mock-up (`activity_settings_tabular_layout.html`, 2026-12-04).
 *
 * Two modes behind one toggle:
 *   - **Spec table** — what the activity's progress form asks, in the order the dialog asks it, with
 *     the rule each part runs under. Hidden parts are struck through and take no number; a part that
 *     follows the project's own setting says "(project)".
 *   - **Mini test** — a working mock of that form: pick a status, fill the fields, press Test submit,
 *     and see whether the real form would save or what it would stop on. Nothing is written.
 *
 * The rules are the real ones: a part's use is the activity's own (`activity.form`) or the project's
 * (`projectFormUse`), fields are checked with `validateCustomFieldValues`, and the photographs follow
 * the same "what is actually asked" logic the progress dialog applies.
 */

import { useMemo, useState } from "react";
import {
  TOWER_CUSTOM_FIELD_TYPE_LABELS,
  TOWER_DOCUMENT_ACCEPT_LABELS,
  activityAllowsHold,
  activityStatusNeedsReason,
  isActivityComplete,
  nextActivityStatuses,
  projectFormUse,
  statusesForMode,
  towerFieldSetting,
  towerFieldsForActivity,
  validateCustomFieldValues,
  type TowerActivityConfig,
  type TowerActivityStatus,
  type TowerCustomFieldDef,
  type TowerCustomFieldValues,
  type TowerFieldUse,
  type TowerProgressSettings,
  type TowerUpdateFormPart,
} from "@/lib/project-management-tower-progress";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { CustomFieldInput } from "./tower-custom-fields";
import { ACCENT_HEX } from "./pictorial-shared";
import { styleSteps } from "./settings-activities";

/* ── The spec rows ──────────────────────────────────────────────────────────────────────────── */

type Rule = TowerFieldUse | "always" | "when";

const RULE_CHIP: Record<Rule, { label: string; className: string }> = {
  always: { label: "Always", className: "border-rose-200 bg-rose-50 text-rose-700" },
  required: { label: "Required", className: "border-rose-200 bg-rose-50 text-rose-700" },
  optional: { label: "Optional", className: "border-violet-200 bg-violet-50 text-violet-700" },
  when: { label: "When", className: "border-sky-200 bg-sky-50 text-sky-700" },
  hidden: { label: "Hidden", className: "border-transparent bg-muted text-muted-foreground" },
};

interface SpecRow {
  key: string;
  field: string;
  detail: string;
  rule: Rule;
  /** The part follows the project's own setting rather than one made for this activity. */
  fromProject?: boolean;
}

const fieldRule = (field: TowerCustomFieldDef): Rule =>
  field.required && field.type !== "checkbox" ? "required" : "optional";

const fieldDetail = (field: TowerCustomFieldDef, prefix = "") =>
  `${prefix}${TOWER_CUSTOM_FIELD_TYPE_LABELS[field.type]}${field.unit ? ` · ${field.unit}` : ""}`;

/** What the photographs part actually asks, once the slots and the evidence rule are applied. */
function photoRule(activity: TowerActivityConfig, settings: TowerProgressSettings) {
  const own = activity.form.photos;
  const required = activity.photoSlots.filter((slot) => slot.required).map((slot) => slot.label.trim() || "Untitled");
  const offered = activity.photoSlots.length;
  if (own === "hidden") return { detail: "Not asked for", rule: "hidden" as Rule, blocks: false, required };
  if (own === "optional" || required.length === 0) {
    return {
      detail: `${offered} slot${offered === 1 ? "" : "s"} offered, none required`,
      rule: "optional" as Rule,
      blocks: false,
      required: [] as string[],
    };
  }
  if (own === "required" || settings.evidenceEnforcement === "block") {
    return { detail: `Needed to complete: ${required.join(", ")}`, rule: "required" as Rule, blocks: true, required };
  }
  return { detail: `Tower flagged until uploaded: ${required.join(", ")}`, rule: "optional" as Rule, blocks: false, required };
}

/** The progress dialog's parts for this activity, in the order the dialog asks them. */
function specRows(activity: TowerActivityConfig, settings: TowerProgressSettings): SpecRow[] {
  const label = (key: string) => towerFieldSetting(settings.fieldControl, "update", key).label;
  const partUse = (part: TowerUpdateFormPart) => activity.form[part] ?? projectFormUse(part, settings);

  const hold = activityAllowsHold(activity);
  const rows: SpecRow[] = [
    { key: "status", field: label("status"), detail: styleSteps(activity.recording, hold), rule: "always" },
    { key: "date", field: label("progressDate"), detail: "The day the work was done", rule: "always" },
  ];
  if (activity.measure === "span") {
    rows.push({ key: "quantity", field: label("quantityM"), detail: "Needed to complete a span", rule: "when" });
  }
  rows.push({
    key: "gps",
    field: "Location fix",
    detail: partUse("gps") === "required" ? "Captured as the form opens" : "Capture GPS button",
    rule: partUse("gps"),
    fromProject: !activity.form.gps,
  });
  if (activity.recording === "full") {
    rows.push({
      key: "reason",
      field: label("reason"),
      detail: hold ? "On hold, blocked or rejected" : "Blocked or rejected",
      rule: "when",
    });
  } else if (hold) {
    rows.push({ key: "reason", field: label("reason"), detail: "On hold — the hindrance", rule: "when" });
  }
  rows.push({
    key: "remarks",
    field: label("remarks"),
    detail: "Free text",
    rule: partUse("remarks"),
    fromProject: !activity.form.remarks,
  });
  towerFieldsForActivity(settings.towerFields, activity.key).forEach((field) => {
    rows.push({
      key: `tower-field-${field.id}`,
      field: field.label.trim() || "Untitled field",
      detail: fieldDetail(field, "Tower field · "),
      rule: fieldRule(field),
      fromProject: true,
    });
  });
  activity.fields
    .filter((field) => field.enabled)
    .forEach((field) => {
      rows.push({
        key: `field-${field.id}`,
        field: field.label.trim() || "Untitled field",
        detail: fieldDetail(field),
        rule: fieldRule(field),
      });
    });
  const photos = photoRule(activity, settings);
  rows.push({
    key: "photos",
    field: "Site photographs",
    detail: photos.detail,
    rule: photos.rule,
    fromProject: !activity.form.photos,
  });
  (activity.documentSlots ?? []).forEach((slot) => {
    rows.push({
      key: `document-${slot.id}`,
      field: slot.label.trim() || "Untitled document",
      detail: `Upload · ${TOWER_DOCUMENT_ACCEPT_LABELS[slot.accept]} · several files${slot.required ? " · needed to complete" : ""}`,
      rule: slot.required ? "required" : "optional",
    });
  });
  if (activity.otherDocuments) {
    rows.push({
      key: "documents-other",
      field: "Other documents",
      detail: "Upload · any file · named by the person uploading",
      rule: "optional",
    });
  }
  return rows;
}

/* ── The card ───────────────────────────────────────────────────────────────────────────────── */

type Mode = "spec" | "test";

export function ActivityFormPreview({
  activity,
  settings,
}: {
  activity: TowerActivityConfig;
  settings: TowerProgressSettings;
}) {
  const [mode, setMode] = useState<Mode>("spec");
  const rows = useMemo(() => specRows(activity, settings), [activity, settings]);
  const shown = rows.filter((row) => row.rule !== "hidden");
  const mandatory = rows.filter((row) => row.rule === "always" || row.rule === "required").length;
  const name = activity.label.trim() || "This activity";

  return (
    <section className="min-w-0 overflow-hidden rounded-lg border border-border/60 bg-card text-[12px] shadow-sm">
      <div className="flex items-center justify-between gap-2 border-b border-border/60 bg-muted/50 px-3 py-1.5">
        <div className="min-w-0">
          <h2 className="text-[12px] font-bold tracking-tight">Form preview</h2>
          <p className="truncate text-[10.5px] text-muted-foreground">
            {name} · {shown.length} active part{shown.length === 1 ? "" : "s"}
          </p>
        </div>
        <div className="inline-flex shrink-0 rounded-md border border-border/60 bg-muted p-0.5" role="group" aria-label="Preview mode">
          {(
            [
              ["spec", "Spec table"],
              ["test", "Mini test"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={mode === key}
              onClick={() => setMode(key)}
              className={cn(
                "rounded px-2 py-0.5 text-[10.5px] font-semibold transition-colors",
                mode === key ? "bg-card text-violet-700 shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {mode === "spec" ? <SpecTable rows={rows} shown={shown} /> : <MiniTest activity={activity} settings={settings} />}

      <div className="flex items-center justify-between border-t border-border/60 bg-muted/50 px-3 py-1.5 text-[11px] text-muted-foreground">
        <span>
          Active: <strong className="text-foreground">{shown.length}</strong>
        </span>
        <span>
          Mandatory: <strong className="text-rose-600">{mandatory}</strong>
        </span>
      </div>
    </section>
  );
}

function SpecTable({ rows, shown }: { rows: SpecRow[]; shown: SpecRow[] }) {
  const head = "border-b border-border/60 bg-muted/50 px-2.5 py-1.5 text-[10.5px] font-bold uppercase tracking-wide text-muted-foreground";
  return (
    <table className="w-full table-fixed border-collapse">
      <thead>
        <tr>
          <th scope="col" className={cn(head, "w-8 text-center")}>
            #
          </th>
          <th scope="col" className={cn(head, "text-left")}>
            Field
          </th>
          <th scope="col" className={cn(head, "w-[5.5rem] text-right")}>
            Rule
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const hidden = row.rule === "hidden";
          // Numbered as the form shows them: a hidden part takes no number.
          const number = shown.indexOf(row) + 1;
          const chip = RULE_CHIP[row.rule];
          return (
            <tr key={row.key} className={cn("border-b border-border/60 last:border-0", hidden && "bg-muted/40 opacity-60")}>
              <td className="px-2.5 py-1.5 text-center align-middle text-[11px] font-bold tabular-nums text-muted-foreground">
                {hidden ? "–" : number}
              </td>
              <td className="min-w-0 px-2.5 py-1.5 align-middle">
                <div className={cn("truncate font-semibold", hidden && "text-muted-foreground line-through")} title={row.field}>
                  {row.field}
                </div>
                <div className="break-words text-[10.5px] leading-tight text-muted-foreground">{row.detail}</div>
              </td>
              <td className="px-2.5 py-1.5 text-right align-middle">
                <span className={cn("inline-block rounded border px-1.5 py-0.5 text-[10px] font-bold", chip.className)}>
                  {chip.label}
                </span>
                {row.fromProject ? (
                  <span className="block text-[9.5px] font-medium text-muted-foreground">(project)</span>
                ) : null}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/* ── Mini test ──────────────────────────────────────────────────────────────────────────────── */

const localToday = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
};

function MiniTest({ activity, settings }: { activity: TowerActivityConfig; settings: TowerProgressSettings }) {
  const label = (key: string) => towerFieldSetting(settings.fieldControl, "update", key).label;
  const partUse = (part: TowerUpdateFormPart) => activity.form[part] ?? projectFormUse(part, settings);

  const hold = activityAllowsHold(activity);
  const options: TowerActivityStatus[] = statusesForMode(activity.recording, hold).filter(
    (status) => status !== "Not Started",
  );
  const defaultStatus: TowerActivityStatus =
    nextActivityStatuses("Not Started", activity.recording, hold)[0] ?? options[0] ?? "Completed";
  const [chosen, setChosen] = useState<TowerActivityStatus | null>(null);
  // A status the recording style no longer offers falls back to its first step.
  const status = chosen && options.includes(chosen) ? chosen : defaultStatus;

  const [date, setDate] = useState(localToday);
  const [hasFix, setHasFix] = useState(false);
  const [remarks, setRemarks] = useState("");
  const [reason, setReason] = useState("");
  const [lengthM, setLengthM] = useState("");
  const [towerValues, setTowerValues] = useState<TowerCustomFieldValues>({});
  const [ownValues, setOwnValues] = useState<TowerCustomFieldValues>({});
  const [attached, setAttached] = useState<ReadonlySet<string>>(() => new Set());
  /** Document slots with a pretend file, by id. */
  const [attachedDocuments, setAttachedDocuments] = useState<ReadonlySet<string>>(() => new Set());
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const documentSlots = activity.documentSlots ?? [];

  const gpsUse = partUse("gps");
  const remarksUse = partUse("remarks");
  const photos = photoRule(activity, settings);
  const towerFields = towerFieldsForActivity(settings.towerFields, activity.key);
  const ownFields = activity.fields.filter((field) => field.enabled);
  const completing = isActivityComplete(status);
  const needsReason = activityStatusNeedsReason(status);
  const colour = ACCENT_HEX[activity.accent] ?? "#475569";

  const change = <T,>(setter: (value: T) => void) => (value: T) => {
    setter(value);
    setResult(null);
  };

  const testSubmit = () => {
    const problems: string[] = [];
    if (!date) problems.push(`${label("progressDate")} is needed.`);
    if (needsReason && !reason.trim()) problems.push(`${label("reason")} is needed for ${status}.`);
    if (activity.measure === "span" && completing && !(Number(lengthM) > 0)) {
      problems.push(`${label("quantityM")} is needed to complete a span.`);
    }
    if (gpsUse === "required" && !hasFix) problems.push("A location fix is needed.");
    if (remarksUse === "required" && !remarks.trim()) problems.push(`${label("remarks")} is required.`);
    validateCustomFieldValues(towerFields, towerValues).forEach((issue) => problems.push(issue.message));
    validateCustomFieldValues(ownFields, ownValues).forEach((issue) => problems.push(issue.message));
    const missingPhotos = completing ? photos.required.filter((slot) => !attached.has(slot)) : [];
    if (missingPhotos.length && photos.blocks) problems.push(`Needs photographs: ${missingPhotos.join(", ")}.`);
    const missingDocuments = completing
      ? documentSlots.filter((slot) => slot.required && !attachedDocuments.has(slot.id))
      : [];
    if (missingDocuments.length) {
      problems.push(`Needs documents: ${missingDocuments.map((slot) => slot.label.trim() || "Untitled").join(", ")}.`);
    }

    if (problems.length) {
      setResult({ ok: false, message: problems[0] });
    } else if (missingPhotos.length) {
      setResult({ ok: true, message: `Would save — the tower is flagged until these arrive: ${missingPhotos.join(", ")}.` });
    } else {
      setResult({ ok: true, message: "Would save." });
    }
  };

  const fieldLabel = "mb-1 block text-[10.5px] font-bold text-muted-foreground";
  const star = <span className="text-rose-600"> *</span>;

  return (
    <div className="space-y-2.5 bg-muted/20 p-3">
      <div className="flex items-center justify-between gap-2 border-b border-border/60 pb-1.5 text-[11px]">
        <span className="flex min-w-0 items-center gap-1.5 font-bold">
          <span className="keep-light h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: colour }} aria-hidden="true" />
          <span className="truncate">{activity.label.trim() || "Activity"}</span>
        </span>
        <span className="shrink-0 text-[10px] font-semibold text-muted-foreground">
          {activity.measure === "span" ? "A span" : "A tower"} · nothing is saved
        </span>
      </div>

      <div>
        <span className={fieldLabel}>
          {label("status")}
          {star}
        </span>
        <div className="flex flex-wrap gap-1 rounded-md bg-muted p-0.5" role="radiogroup" aria-label={label("status")}>
          {options.map((option) => (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={status === option}
              onClick={() => change(setChosen)(option)}
              className={cn(
                "flex-1 whitespace-nowrap rounded px-1.5 py-1 text-[10.5px] font-semibold transition-colors",
                status === option ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {option}
            </button>
          ))}
        </div>
      </div>

      <div>
        <label htmlFor="preview-test-date" className={fieldLabel}>
          {label("progressDate")}
          {star}
        </label>
        <Input
          id="preview-test-date"
          type="date"
          value={date}
          onChange={(event) => change(setDate)(event.target.value)}
          className="h-7 px-2 text-[11.5px]"
        />
      </div>

      {activity.measure === "span" && completing ? (
        <div>
          <label htmlFor="preview-test-length" className={fieldLabel}>
            {label("quantityM")}
            {star}
          </label>
          <Input
            id="preview-test-length"
            type="number"
            inputMode="decimal"
            min={0}
            value={lengthM}
            placeholder="Metres"
            onChange={(event) => change(setLengthM)(event.target.value)}
            className="h-7 px-2 text-[11.5px]"
          />
        </div>
      ) : null}

      {gpsUse !== "hidden" ? (
        <div>
          <span className={fieldLabel}>
            Location fix
            {gpsUse === "required" ? star : null}
          </span>
          <button
            type="button"
            aria-pressed={hasFix}
            onClick={() => change(setHasFix)(!hasFix)}
            className={cn(
              "h-7 w-full rounded-md border px-2 text-[11px] font-semibold transition-colors",
              hasFix
                ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                : "border-border/60 bg-card text-muted-foreground hover:text-foreground",
            )}
          >
            {hasFix ? "✓ 20.8776° N, 85.0593° E (sample)" : "Capture GPS"}
          </button>
        </div>
      ) : null}

      {needsReason ? (
        <div>
          <label htmlFor="preview-test-reason" className={fieldLabel}>
            {label("reason")}
            {star}
          </label>
          <Input
            id="preview-test-reason"
            value={reason}
            placeholder={`Why it is ${status.toLowerCase()}`}
            onChange={(event) => change(setReason)(event.target.value)}
            className="h-7 px-2 text-[11.5px]"
          />
        </div>
      ) : null}

      {remarksUse !== "hidden" ? (
        <div>
          <label htmlFor="preview-test-remarks" className={fieldLabel}>
            {label("remarks")}
            {remarksUse === "required" ? star : null}
          </label>
          <Input
            id="preview-test-remarks"
            value={remarks}
            placeholder="Notes"
            onChange={(event) => change(setRemarks)(event.target.value)}
            className="h-7 px-2 text-[11.5px]"
          />
        </div>
      ) : null}

      {[
        { fields: towerFields, values: towerValues, setValues: setTowerValues, prefix: "tower" },
        { fields: ownFields, values: ownValues, setValues: setOwnValues, prefix: "own" },
      ].map(({ fields, values, setValues, prefix }) =>
        fields.map((field) => {
          const id = `preview-test-${prefix}-${field.id}`;
          return (
            <div key={id}>
              <label htmlFor={id} className={fieldLabel}>
                {field.label.trim() || "Untitled field"}
                {prefix === "tower" ? <span className="font-medium"> (tower)</span> : null}
                {fieldRule(field) === "required" ? star : null}
              </label>
              <CustomFieldInput
                id={id}
                field={field}
                compact
                value={values[field.id]}
                onChange={(value) => {
                  const next = { ...values };
                  if (value === undefined) delete next[field.id];
                  else next[field.id] = value;
                  setValues(next);
                  setResult(null);
                }}
              />
            </div>
          );
        }),
      )}

      {photos.rule !== "hidden" && activity.photoSlots.length ? (
        <div>
          <span className={fieldLabel}>
            Site photographs ({activity.photoSlots.length})
            {photos.rule === "required" ? star : null}
          </span>
          <div className="flex flex-wrap gap-1">
            {activity.photoSlots.map((slot) => {
              const name = slot.label.trim() || "Untitled";
              const on = attached.has(name);
              return (
                <button
                  key={slot.kind}
                  type="button"
                  aria-pressed={on}
                  title={on ? "Attached (pretend) — tap to remove" : "Tap to pretend a photograph is attached"}
                  onClick={() => {
                    const next = new Set(attached);
                    if (on) next.delete(name);
                    else next.add(name);
                    setAttached(next);
                    setResult(null);
                  }}
                  className={cn(
                    "rounded border px-2 py-0.5 text-[10px] font-medium transition-colors",
                    on
                      ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                      : "border-dashed border-border bg-card text-muted-foreground hover:text-foreground",
                  )}
                >
                  {on ? "✓ " : "+ "}
                  {name}
                  {slot.required ? " *" : ""}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {documentSlots.length || activity.otherDocuments ? (
        <div>
          <span className={fieldLabel}>Documents ({documentSlots.length + (activity.otherDocuments ? 1 : 0)})</span>
          <div className="flex flex-wrap gap-1">
            {documentSlots.map((slot) => {
              const name = slot.label.trim() || "Untitled";
              const on = attachedDocuments.has(slot.id);
              return (
                <button
                  key={slot.id}
                  type="button"
                  aria-pressed={on}
                  title={on ? "Attached (pretend) — tap to remove" : "Tap to pretend files are attached"}
                  onClick={() => {
                    const next = new Set(attachedDocuments);
                    if (on) next.delete(slot.id);
                    else next.add(slot.id);
                    setAttachedDocuments(next);
                    setResult(null);
                  }}
                  className={cn(
                    "rounded border px-2 py-0.5 text-[10px] font-medium transition-colors",
                    on
                      ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                      : "border-dashed border-border bg-card text-muted-foreground hover:text-foreground",
                  )}
                >
                  {on ? "✓ " : "+ "}
                  {name}
                  {slot.required ? " *" : ""}
                </button>
              );
            })}
            {activity.otherDocuments ? (
              <span
                className="rounded border border-dashed border-border bg-card px-2 py-0.5 text-[10px] font-medium text-muted-foreground"
                title="On the form, the person uploading types the document's name"
              >
                + Other (named when uploaded)
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      <button
        type="button"
        onClick={testSubmit}
        className="keep-light h-7 w-full rounded-md text-[11px] font-bold text-white shadow-sm transition-opacity hover:opacity-90"
        style={{ backgroundColor: colour }}
      >
        Test submit
      </button>
      {result ? (
        <p
          role="status"
          className={cn(
            "rounded-md border px-2 py-1 text-[11px] font-semibold",
            result.ok ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-rose-200 bg-rose-50 text-rose-700",
          )}
        >
          {result.message}
        </p>
      ) : null}
    </div>
  );
}
