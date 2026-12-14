"use client";

/**
 * Settings › Copy from project (the user, 2026-12-14: "i should be able to copy all this setup from
 * other project"): pick another project you can reach, see what its Tower Progress setup holds, tick
 * the parts to bring over — activities, tower fields, field control, general — and they replace this
 * project's own in one save. What this project's lists would lose is named before anything is written.
 *
 * Offered in the slim bar of the settings hub, the activities page and the tower fields page, to
 * whoever may edit this project's settings; the other project only has to be one they may view the
 * settings of.
 */

import { useEffect, useMemo, useState } from "react";
import { collection, getDocs } from "firebase/firestore";
import { AlertTriangle, Copy, Loader2 } from "lucide-react";
import { db } from "@/lib/firebase";
import { PM_PROJECT_COLLECTION } from "@/lib/project-management-projects";
import {
  TOWER_PROGRESS_PERMISSION_RESOURCE,
  validateTowerProgressSettings,
  type TowerProgressSettings,
} from "@/lib/project-management-tower-progress";
import {
  TOWER_SETTINGS_COPY_PARTS,
  copyTowerSettings,
  towerSettingsCopyLosses,
  type TowerSettingsCopyPart,
} from "@/lib/project-management-tower-settings-copy";
import { loadTowerProgressSettingsOf, saveTowerProgressSettings } from "@/lib/project-management-tower-service";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useToast } from "@/hooks/use-toast";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import { cn } from "@/lib/utils";
import { useTowerProgress } from "./tower-progress-provider";

interface SourceProject {
  /** `projects` doc id — where its settings live, and what grants are keyed by. */
  id: string;
  name: string;
}

const ALL_PARTS: TowerSettingsCopyPart[] = TOWER_SETTINGS_COPY_PARTS.map((part) => part.key);

/** One line on what a part of a setup holds. */
function partSummary(part: TowerSettingsCopyPart, settings: TowerProgressSettings): string {
  if (part === "activities") {
    const on = settings.activities.filter((activity) => activity.enabled);
    return `${on.length} on: ${on.map((activity) => activity.label).join(", ") || "none"}`;
  }
  if (part === "towerFields") {
    const fields = settings.towerFields.filter((field) => field.enabled);
    return fields.length ? `${fields.length}: ${fields.map((field) => field.label).join(", ")}` : "None";
  }
  if (part === "fieldControl") {
    const changed =
      Object.keys(settings.fieldControl.tower ?? {}).length + Object.keys(settings.fieldControl.update ?? {}).length;
    return changed ? `${changed} field${changed === 1 ? "" : "s"} renamed, hidden or required` : "As standard";
  }
  return [
    settings.evidenceEnforcement === "block" ? "Photographs block a completion" : "Photographs only warn",
    settings.requireGps ? "GPS required" : "GPS optional",
    `Delayed after ${settings.delayThresholdDays} day${settings.delayThresholdDays === 1 ? "" : "s"}`,
  ].join(" · ");
}

/** The slim bar's button, sized as its Reset and Save, and the dialog it opens. */
export function CopySettingsFromProject({
  disabled,
  disabledReason,
}: {
  /** While the page has unsaved changes, which a copy would throw away. */
  disabled?: boolean;
  disabledReason?: string;
}) {
  const { project, settings, permissions, actor, reload } = useTowerProgress();
  const [open, setOpen] = useState(false);
  if (!permissions.editSettings || !project) return null;
  return (
    <>
      <button
        type="button"
        disabled={disabled}
        title={disabled ? disabledReason : "Copy this setup from another project"}
        onClick={() => setOpen(true)}
        className="flex h-7 items-center gap-1 rounded-md border border-white/20 bg-white/15 px-2.5 text-[11px] font-semibold text-white transition hover:bg-white/25 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <Copy className="h-3 w-3" aria-hidden="true" /> Copy from project
      </button>
      {open ? (
        <CopySettingsDialog
          onClose={() => setOpen(false)}
          projectId={project.globalProjectId}
          projectName={project.projectName}
          settings={settings}
          onCopy={async (next, keys) => {
            if (!actor) throw new Error("Not signed in.");
            await saveTowerProgressSettings(project, next, actor, { only: keys });
            await reload();
          }}
        />
      ) : null}
    </>
  );
}

function CopySettingsDialog({
  onClose,
  projectId,
  projectName,
  settings,
  onCopy,
}: {
  onClose: () => void;
  projectId: string;
  projectName: string;
  settings: TowerProgressSettings;
  onCopy: (next: TowerProgressSettings, keys: ReturnType<typeof copyTowerSettings>["keys"]) => Promise<void>;
}) {
  const { can, canReachPmProject } = useAuthorization();
  const { toast } = useToast();
  const [projects, setProjects] = useState<SourceProject[] | null>(null);
  const [sourceId, setSourceId] = useState("");
  /** The chosen project's setup: undefined while loading, null when it has saved none. */
  const [source, setSource] = useState<TowerProgressSettings | null | undefined>(undefined);
  const [loadError, setLoadError] = useState("");
  const [parts, setParts] = useState<TowerSettingsCopyPart[]>(ALL_PARTS);
  const [isCopying, setIsCopying] = useState(false);

  // The projects to copy from: every other one this person reaches and may view the settings of.
  useEffect(() => {
    let cancelled = false;
    void getDocs(collection(db, PM_PROJECT_COLLECTION))
      .then((snapshot) => {
        if (cancelled) return;
        const byId = new Map<string, SourceProject>();
        snapshot.docs.forEach((mapping) => {
          const data = mapping.data();
          const id = String(data.globalProjectId ?? "");
          if (!id || id === projectId || byId.has(id)) return;
          if (!canReachPmProject(id) || !can("View Settings", TOWER_PROGRESS_PERMISSION_RESOURCE, id)) return;
          byId.set(id, { id, name: String(data.projectName || data.globalProjectName || id) });
        });
        setProjects([...byId.values()].sort((a, b) => a.name.localeCompare(b.name)));
      })
      .catch((error) => {
        console.error("Failed to list projects to copy Tower Progress settings from:", error);
        if (!cancelled) setProjects([]);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, can, canReachPmProject]);

  const choose = (id: string) => {
    setSourceId(id);
    setSource(undefined);
    setLoadError("");
    void loadTowerProgressSettingsOf(id)
      .then((loaded) => setSource(loaded))
      .catch((error) => {
        console.error("Failed to read the other project's Tower Progress settings:", error);
        setLoadError("That project's settings could not be read.");
        setSource(null);
      });
  };

  const sourceName = projects?.find((entry) => entry.id === sourceId)?.name ?? "";
  const losses = useMemo(
    () => (source ? towerSettingsCopyLosses(settings, source, parts) : { activities: [], towerFields: [] }),
    [settings, source, parts],
  );
  const toggle = (part: TowerSettingsCopyPart, on: boolean) =>
    setParts((current) => (on ? ALL_PARTS.filter((key) => key === part || current.includes(key)) : current.filter((key) => key !== part)));

  const copy = async () => {
    if (!source || !parts.length) return;
    const next = copyTowerSettings(settings, source, parts);
    const problems = validateTowerProgressSettings(next.settings);
    if (problems.length) {
      toast({ title: "Not copied", description: problems[0].message, variant: "destructive" });
      return;
    }
    setIsCopying(true);
    try {
      await onCopy(next.settings, next.keys);
      toast({
        title: "Setup copied",
        description: `${TOWER_SETTINGS_COPY_PARTS.filter((part) => parts.includes(part.key))
          .map((part) => part.label)
          .join(", ")} from ${sourceName}.`,
      });
      onClose();
    } catch (error) {
      console.error("Failed to copy Tower Progress settings:", error);
      toast({ title: "Not copied", description: "The settings could not be saved. Try again.", variant: "destructive" });
    } finally {
      setIsCopying(false);
    }
  };

  const head = "border-b border-border/60 bg-muted/50 px-2.5 py-1.5 text-left text-[11px] font-bold uppercase tracking-wide text-muted-foreground";

  return (
    <Dialog open onOpenChange={(next) => (!next && !isCopying ? onClose() : undefined)}>
      <DialogContent className={cn(PM_DIALOG.content, "sm:max-w-2xl")}>
        <DialogHeader className={PM_DIALOG.header}>
          <DialogTitle>Copy setup from another project</DialogTitle>
          <DialogDescription>
            The parts you tick replace {projectName || "this project"}&apos;s own.
          </DialogDescription>
        </DialogHeader>

        <div className={PM_DIALOG.body}>
          <div className="space-y-2">
            <Label htmlFor="copy-settings-project">Copy from</Label>
            <Select value={sourceId} onValueChange={choose} disabled={!projects?.length || isCopying}>
              <SelectTrigger id="copy-settings-project" className="text-left">
                <SelectValue
                  placeholder={
                    projects === null ? "Loading projects…" : projects.length ? "Pick a project" : "No other project you can copy from"
                  }
                />
              </SelectTrigger>
              <SelectContent>
                {(projects ?? []).map((entry) => (
                  <SelectItem key={entry.id} value={entry.id}>
                    <span className="block truncate">{entry.name}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {sourceId && source === undefined ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Reading {sourceName}&apos;s setup…
            </p>
          ) : null}

          {sourceId && source === null ? (
            <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">
              {loadError || `${sourceName} has saved no Tower Progress setup — it uses the standard one.`}
            </p>
          ) : null}

          {source ? (
            <div className="min-w-0 overflow-x-auto rounded-md border">
              <table className="w-full min-w-[480px] border-collapse text-[12.5px]">
                <thead>
                  <tr>
                    <th scope="col" className={cn(head, "w-32")}>
                      Part
                    </th>
                    <th scope="col" className={head}>
                      In {sourceName}
                    </th>
                    <th scope="col" className={cn(head, "w-16 text-center")}>
                      Copy
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {TOWER_SETTINGS_COPY_PARTS.map((part) => {
                    const id = `copy-part-${part.key}`;
                    return (
                      <tr key={part.key} className="border-b border-border/60 last:border-0">
                        <td className="px-2.5 py-2 font-semibold">
                          <label htmlFor={id}>{part.label}</label>
                        </td>
                        <td className="px-2.5 py-2 text-muted-foreground">{partSummary(part.key, source)}</td>
                        <td className="px-2.5 py-2 text-center">
                          <Checkbox
                            id={id}
                            checked={parts.includes(part.key)}
                            disabled={isCopying}
                            onCheckedChange={(checked) => toggle(part.key, checked === true)}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : null}

          {source && (losses.activities.length || losses.towerFields.length) ? (
            <Alert>
              <AlertTriangle className="h-4 w-4" />
              <AlertTitle>Leaving this project&apos;s lists</AlertTitle>
              <AlertDescription className="text-xs">
                {[
                  losses.activities.length ? `Activities: ${losses.activities.join(", ")}.` : "",
                  losses.towerFields.length ? `Tower fields: ${losses.towerFields.join(", ")}.` : "",
                ]
                  .filter(Boolean)
                  .join(" ")}{" "}
                {sourceName} has none of these. What was recorded under them is kept, hidden, as when one
                is switched off.
              </AlertDescription>
            </Alert>
          ) : null}
        </div>

        <DialogFooter className={PM_DIALOG.footer}>
          <Button variant="outline" onClick={onClose} disabled={isCopying}>
            Cancel
          </Button>
          <Button onClick={() => void copy()} disabled={!source || !parts.length || isCopying}>
            {isCopying ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Copy className="mr-2 h-4 w-4" />}
            Copy {parts.length} part{parts.length === 1 ? "" : "s"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
