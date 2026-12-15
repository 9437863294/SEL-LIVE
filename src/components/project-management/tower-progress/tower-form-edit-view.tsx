"use client";

/**
 * Edit tower — one tower's details on a full page, in place of the old dialog: the built-in fields
 * the project's field control shows, then its own tower fields. Editing details never touches
 * recorded progress or photographs; the save rewrites the details and the custom values only
 * (keeping values of fields that have since been switched off).
 */

import { useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { Loader2, Pencil, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { InfoTip } from "@/components/shared/info-tip";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useToast } from "@/hooks/use-toast";
import {
  isActivityTowerField,
  towerFieldsForRecord,
  towerLabel,
  towerProgressHref,
} from "@/lib/project-management-tower-progress";
import { TOWER_CONCURRENT_UPDATE, saveTower } from "@/lib/project-management-tower-service";
import { CustomFieldsSection } from "./tower-custom-fields";
import {
  EmptyState,
  HERO_PRIMARY_BUTTON,
  HERO_SECONDARY_BUTTON,
  TowerProgressHero,
  TowerProgressShell,
} from "./tower-progress-ui";
import { useTowerProgress } from "./tower-progress-provider";
import {
  TowerStringsSection,
  towerStringsDraft,
  towerStringsValueOf,
  type TowerStringsValue,
} from "./tower-strings-section";
import {
  TowerBuiltInInput,
  towerDraftFromValues,
  towerFormValuesOf,
  useTowerFormColumns,
  type TowerBuiltInKey,
  type TowerFormColumn,
  type TowerFormValues,
} from "./tower-form-fields";

export function TowerEditView() {
  const params = useParams();
  const towerId = String(params?.towerId ?? "");
  const { mappingId, project, towers, settings, actor, reload, towerById } = useTowerProgress();
  const { toast } = useToast();
  const tower = towerById(towerId);
  const towerHref = towerProgressHref(mappingId, `towers/${towerId}`);
  const back = useBackNavigation(towerHref);
  const columns = useTowerFormColumns();

  const [values, setValues] = useState<TowerFormValues | null>(null);
  /** Tower or bay, and where its strings go (2026-12-15). */
  const [strings, setStrings] = useState<TowerStringsValue | null>(null);
  const [seededFor, setSeededFor] = useState("");
  const [attempted, setAttempted] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Seeded once per tower, without an effect that would fight the user's edits after a reload.
  if (tower && seededFor !== tower.id) {
    setSeededFor(tower.id);
    setValues(towerFormValuesOf(tower));
    setStrings(towerStringsValueOf(tower));
  }
  const stringsDraft = strings ? towerStringsDraft(strings) : null;

  const otherTowerNos = useMemo(
    () => towers.filter((entry) => entry.id !== towerId).map((entry) => entry.towerNo),
    [towers, towerId],
  );
  const otherLocationNos = useMemo(
    () =>
      towers
        .filter((entry) => entry.id !== towerId)
        .map((entry) => entry.locationNo ?? "")
        .filter(Boolean),
    [towers, towerId],
  );

  const result = useMemo(
    () =>
      values && tower
        ? towerDraftFromValues(
            values,
            { fieldControl: settings.fieldControl, towerFields: settings.towerFields },
            {
              existingTowerNos: otherTowerNos,
              existingLocationNos: otherLocationNos,
              previousCustom: tower.customFields,
            },
          )
        : null,
    [values, tower, settings.fieldControl, settings.towerFields, otherTowerNos, otherLocationNos],
  );

  if (!tower || !values || !result || !strings || !stringsDraft) {
    return (
      <TowerProgressShell>
        <TowerProgressHero title="Edit tower" icon={Pencil} backTo={towerProgressHref(mappingId, "towers")} />
        <EmptyState
          title="Tower not found"
          description="It may have been removed. Go back to the register and open it again."
        />
      </TowerProgressShell>
    );
  }

  // With a list of its own (or as a bay), span lengths live in Strings, not in the details.
  const ownStrings = strings.bay || strings.mode === "own";
  const builtInColumns = columns.filter(
    (column): column is TowerFormColumn & { builtIn: TowerBuiltInKey } =>
      Boolean(column.builtIn) && !(ownStrings && column.builtIn === "spanToNextM"),
  );
  // Required is dropped from the fields filled in during an activity's update: their update asks.
  const ownFields = towerFieldsForRecord(settings.towerFields).filter((field) => field.enabled);
  const entryFields = ownFields.filter((field) => !isActivityTowerField(field));
  const updateFields = ownFields.filter(isActivityTowerField);
  const activityName = (key: string) =>
    settings.activities.find((activity) => activity.key === key)?.label.trim() || key;
  /** Problems with something typed show at once; a required blank once a save has been tried. */
  const errorFor = (key: string, typed: boolean) => (attempted || typed ? result.errors[key] : undefined);
  const customErrors = Object.fromEntries(
    ownFields.map((field) => {
      const value = values.customFields[field.id];
      const typed = value !== undefined && value !== "" && value !== false;
      return [field.id, errorFor(field.id, typed)];
    }),
  );
  const errorCount = Object.keys(result.errors).length + (stringsDraft.error ? 1 : 0);

  const handleSave = async () => {
    if (!project || !actor) return;
    setAttempted(true);
    if (errorCount) {
      toast({
        title: "Fix before saving",
        description: Object.values(result.errors)[0] ?? stringsDraft.error,
        variant: "destructive",
      });
      return;
    }
    setIsSaving(true);
    try {
      // Both keys always given, so "a tower" and "the next on the line" are saved as such.
      await saveTower(
        project,
        { ...result.draft, kind: stringsDraft.kind, spansTo: stringsDraft.spansTo },
        actor,
        tower,
      );
      toast({ title: `Tower ${result.draft.towerNo} updated` });
      await reload();
      back.go({ replace: true });
    } catch (error) {
      const concurrent = error instanceof Error && error.message === TOWER_CONCURRENT_UPDATE;
      if (!concurrent) console.error("Failed to save the tower:", error);
      toast({
        title: concurrent ? "This tower changed" : "Could not save the tower",
        description: concurrent
          ? "Someone else updated or removed it. Refresh and try again."
          : "Check your connection and try again.",
        variant: "destructive",
      });
    } finally {
      setIsSaving(false);
    }
  };

  const actions = (
    <>
      <Button
        variant="outline"
        className={HERO_SECONDARY_BUTTON}
        onClick={() => back.go()}
        disabled={isSaving}
      >
        Cancel
      </Button>
      <Button className={HERO_PRIMARY_BUTTON} onClick={() => void handleSave()} disabled={isSaving}>
        {isSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
        Save
      </Button>
    </>
  );

  return (
    <TowerProgressShell>
      <TowerProgressHero
        title={`Edit ${towerLabel(tower)}`}
        icon={Pencil}
        backTo={towerHref}
        crumbs={[
          ...(project ? [{ label: project.projectName }] : []),
          { label: towerLabel(tower), href: towerHref },
        ]}
        actions={actions}
      />

      <section className="rounded-2xl border bg-card">
        <div className="flex items-center gap-2 border-b px-4 py-3 sm:px-5">
          <h2 className="text-sm font-bold">Tower details</h2>
          <InfoTip label="About editing a tower">
            Editing a tower&apos;s details never changes its recorded progress or photographs.
          </InfoTip>
        </div>
        <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2 sm:p-5 lg:grid-cols-3">
          {builtInColumns.map((column) => {
            const value = values[column.builtIn];
            const error = errorFor(column.key, Boolean(value.trim()));
            const id = `edit-tower-${column.key}`;
            return (
              <div key={column.key} className="min-w-0 space-y-1.5">
                <Label htmlFor={id}>
                  {column.label}
                  {column.required ? <span className="text-destructive"> *</span> : null}
                </Label>
                <TowerBuiltInInput
                  column={column}
                  id={id}
                  value={value}
                  invalid={Boolean(error)}
                  disabled={isSaving}
                  onChange={(next) =>
                    setValues((current) => (current ? { ...current, [column.builtIn]: next } : current))
                  }
                />
                {error ? <p className="text-xs text-destructive">{error}</p> : null}
              </div>
            );
          })}
        </div>
      </section>

      <TowerStringsSection
        tower={tower}
        towers={towers}
        value={strings}
        onChange={setStrings}
        disabled={isSaving}
        error={attempted ? stringsDraft.error : undefined}
      />

      {entryFields.length ? (
        <section className="rounded-2xl border bg-card">
          <div className="border-b px-4 py-3 sm:px-5">
            <h2 className="text-sm font-bold">Project fields</h2>
          </div>
          <CustomFieldsSection
            className="p-4 sm:p-5 lg:grid-cols-3"
            fields={entryFields}
            values={values.customFields}
            onChange={(customFields) =>
              setValues((current) => (current ? { ...current, customFields } : current))
            }
            errors={customErrors}
            disabled={isSaving}
            idPrefix="edit-tower-custom"
          />
        </section>
      ) : null}

      {/* Filled in on an activity's progress update (Settings › Tower fields); here only to correct. */}
      {updateFields.length ? (
        <section className="rounded-2xl border bg-card">
          <div className="flex items-center gap-1.5 border-b px-4 py-3 sm:px-5">
            <h2 className="text-sm font-bold">Filled in on progress updates</h2>
            <InfoTip label="About fields filled in on progress updates">
              These are asked on an activity&apos;s progress update rather than when the tower is
              added: {updateFields
                .map((field) => `${field.label} on ${(field.activities ?? []).map(activityName).join(", ")}`)
                .join("; ")}
              . Change one here only to correct it.
            </InfoTip>
          </div>
          <CustomFieldsSection
            className="p-4 sm:p-5 lg:grid-cols-3"
            fields={updateFields}
            values={values.customFields}
            onChange={(customFields) =>
              setValues((current) => (current ? { ...current, customFields } : current))
            }
            errors={customErrors}
            disabled={isSaving}
            idPrefix="edit-tower-update-field"
          />
        </section>
      ) : null}

      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" onClick={() => back.go()} disabled={isSaving}>
          Cancel
        </Button>
        <Button onClick={() => void handleSave()} disabled={isSaving}>
          {isSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
          Save changes
        </Button>
      </div>
    </TowerProgressShell>
  );
}
