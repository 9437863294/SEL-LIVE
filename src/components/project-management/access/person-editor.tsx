"use client";

/**
 * Settings › Access › one person: what is given here, entry by entry, and on a second tab what they
 * have from roles and the rest, which is changed in Access Management.
 *
 * Changes are kept apart from what is saved. Before they are saved they are shown as a list of what
 * they add and take away, place by place, because one tick can change what somebody may do on every
 * project.
 *
 * Props only: the page loads the people and runs the save.
 */

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { KeyRound, Plus, ShieldCheck } from "lucide-react";
import { PmAccessEntryCard, accessPartId } from "@/components/project-management/access/pm-access-entry-card";
import type { AccessSaveResult, PmAccessProject } from "@/components/project-management/access/use-pm-access";
import { DprStat, DprStatStrip } from "@/components/project-management/dpr/reports-parts";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { PmDataList, PmEmptyState, type PmListColumn } from "@/components/project-management/pm-shell";
import { SettingsField, SettingsFieldError, INVALID_CONTROL, focusSettingsField } from "@/components/project-management/settings-form-kit";
import { SettingsLeaveGuard, SettingsSaveBar } from "@/components/project-management/settings-unsaved";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import {
  countPairs,
  validatePmAccessEntries,
  type PmAccessEntry,
  type PmAccessGroup,
} from "@/lib/project-management-access";
import {
  ALL_PROJECTS,
  accessChanges,
  accessProblems,
  accessProjectName,
  inheritedLines,
  type AccessLine,
  type AccessPerson,
  type ProjectNames,
} from "@/lib/project-management-settings-access";

const show = (value: number) => value.toLocaleString("en-IN");
const rightsText = (count: number) => `${show(count)} ${count === 1 ? "right" : "rights"}`;
/** "2 rights added, 1 taken away"; a side with nothing in it is left out. */
const changeText = ({ added, removed }: { added: number; removed: number }, isDone: boolean) =>
  [
    added ? `${rightsText(added)} ${isDone ? "added" : "to add"}` : "",
    removed ? `${added ? show(removed) : rightsText(removed)} ${isDone ? "taken away" : "to take away"}` : "",
  ]
    .filter(Boolean)
    .join(", ");

/** Brings the part of an entry that has to be put right to the top, once it has been drawn. */
const showPart = (id: string) =>
  window.requestAnimationFrame(() =>
    window.requestAnimationFrame(() => {
      const part = document.getElementById(id);
      part?.scrollIntoView({ block: "start" });
      part?.focus({ preventScroll: true });
    }),
  );

export function PersonEditor({
  person,
  catalogue,
  projects,
  projectNames,
  readOnly,
  accessManagementHref,
  onSave,
}: {
  person: AccessPerson;
  catalogue: PmAccessGroup[];
  projects: PmAccessProject[];
  projectNames: ProjectNames;
  readOnly: boolean;
  /** The person's page in Access Management; left out when the reader may not open it. */
  accessManagementHref?: string;
  onSave: (entries: PmAccessEntry[], reason: string) => Promise<AccessSaveResult>;
}) {
  const { toast } = useToast();
  /** The entries as edited; null while they are as saved. */
  const [typed, setTyped] = useState<PmAccessEntry[] | null>(null);
  const [tab, setTab] = useState("given");
  /** Problems are only marked once somebody has tried to save. */
  const [isChecked, setIsChecked] = useState(false);
  const [isReviewing, setIsReviewing] = useState(false);
  const [reason, setReason] = useState("");
  const [isReasonMissing, setIsReasonMissing] = useState(false);
  const [failure, setFailure] = useState("");
  const nextId = useRef(1);

  const entries = typed ?? person.entries;
  /** What saving would change; a right that changes on several projects at once counts once, as it is listed. */
  const review = useMemo(() => {
    const changes = accessChanges(person.entries, entries, { catalogue, names: projectNames });
    const count = (side: "added" | "removed") =>
      changes.reduce((total, { screens }) => total + screens.reduce((sum, screen) => sum + screen[side].length, 0), 0);
    return { added: count("added"), removed: count("removed"), changes };
  }, [person.entries, entries, catalogue, projectNames]);
  const problems = useMemo(() => accessProblems(entries, catalogue), [entries, catalogue]);
  // Whatever else the server would refuse; rare enough to be said in the bar alone.
  const refusal = problems.length ? "" : (validatePmAccessEntries(entries)[0] ?? "");
  const isChanged = review.added + review.removed > 0;
  const isDirty = !readOnly && typed !== null && (isChanged || problems.length > 0);

  // The last review stays in the dialog while it fades out: once saved, nothing is changed any more.
  const [shown, setShown] = useState(review);
  if (isReviewing && shown !== review && isChanged) setShown(review);

  const inherited = useMemo(
    () => inheritedLines(person, { catalogue, names: projectNames }),
    [person, catalogue, projectNames],
  );

  const hasAll = entries.some((entry) => entry.scope === "all");
  // An entry with nothing ticked yet applies nowhere.
  const giving = entries.filter((entry) => countPairs(entry.permissions) > 0);
  const projectIds = [...new Set(giving.flatMap((entry) => entry.projectIds))];
  const where = giving.some((entry) => entry.scope === "all")
    ? ALL_PROJECTS
    : projectIds.length === 1
      ? accessProjectName(projectNames, projectIds[0])
      : projectIds.length
        ? `${show(projectIds.length)} projects`
        : "No projects";
  const given = entries.reduce((total, entry) => total + countPairs(entry.permissions), 0);

  const addEntry = () => {
    const id = `new-${nextId.current++}`;
    setTyped([...entries, { id, scope: hasAll ? "projects" : "all", projectIds: [], permissions: {} }]);
  };

  const askToSave = () => {
    const [first] = problems;
    if (first) {
      setIsChecked(true);
      setTab("given");
      showPart(accessPartId(first.entryId, first.part));
    } else if (refusal) {
      setIsChecked(true);
    } else {
      setIsReviewing(true);
    }
  };

  const save = async () => {
    setFailure("");
    if (review.removed > 0 && !reason.trim()) {
      setIsReasonMissing(true);
      focusSettingsField("access-reason");
      // Keeps the dialog open.
      throw new Error("A reason is needed.");
    }
    const result = await onSave(entries, reason.trim());
    if (!result.saved) {
      setFailure(result.message);
      throw new Error(result.message);
    }
    setTyped(null);
    setReason("");
    setIsChecked(false);
    toast({
      title: "Access saved",
      description: `${changeText(review, true)}.`,
    });
  };

  return (
    <>
      <DprStatStrip label="Access in figures" columns={3}>
        <DprStat
          label="Rights given here"
          value={given ? show(given) : "None"}
          accent="#7c3aed"
        />
        <DprStat label="They apply on" value={<span title={where}>{where}</span>} accent="#94a3b8" />
        <DprStat
          label="Rights from roles"
          value={person.inherited.length ? show(person.inherited.length) : "None"}
          accent="#94a3b8"
        />
      </DprStatStrip>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="given">Given here</TabsTrigger>
          <TabsTrigger value="inherited">From roles</TabsTrigger>
        </TabsList>

        <TabsContent value="given" className="mt-3 space-y-4">
          {entries.length === 0 ? (
            <div className="rounded-2xl border border-border/60 bg-card shadow-sm">
              <PmEmptyState
                icon={KeyRound}
                title="Nothing is given here yet"
                description={
                  readOnly
                    ? undefined
                    : "Add an entry, choose all projects or only some, then tick what this person can do there."
                }
                action={
                  readOnly ? undefined : (
                    <Button type="button" onClick={addEntry}>
                      <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
                      Add an entry
                    </Button>
                  )
                }
              />
            </div>
          ) : (
            entries.map((entry, index) => (
              <PmAccessEntryCard
                key={entry.id}
                index={index}
                entry={entry}
                catalogue={catalogue}
                projects={projects}
                projectNames={projectNames}
                takenBy={
                  new Map(
                    entries.flatMap((other, position) =>
                      other.id === entry.id ? [] : other.projectIds.map((id): [string, number] => [id, position + 1]),
                    ),
                  )
                }
                allTaken={entries.some((other) => other.id !== entry.id && other.scope === "all")}
                readOnly={readOnly}
                problems={isChecked ? problems.filter((problem) => problem.entryId === entry.id) : []}
                onChange={(changed) => setTyped(entries.map((item) => (item.id === entry.id ? changed : item)))}
                onRemove={() => setTyped(entries.filter((item) => item.id !== entry.id))}
              />
            ))
          )}
          {!readOnly && entries.length ? (
            <Button
              type="button"
              variant="outline"
              className="h-auto min-h-11 w-full whitespace-normal rounded-2xl border-dashed"
              onClick={addEntry}
            >
              <Plus className="mr-1.5 h-4 w-4 shrink-0" aria-hidden="true" />
              {hasAll ? "Add an entry for certain projects" : "Add another entry"}
            </Button>
          ) : null}
        </TabsContent>

        <TabsContent value="inherited" className="mt-3 space-y-3">
          <InheritedRights lines={inherited} accessManagementHref={accessManagementHref} />
        </TabsContent>
      </Tabs>

      {isDirty ? (
        <SettingsSaveBar
          summary={
            isChecked && (problems.length > 0 || refusal) ? (
              <SettingsFieldError>{refusal || "Put the marked entry right first."}</SettingsFieldError>
            ) : isChanged ? (
              changeText(review, false)
            ) : (
              "An entry is not finished yet"
            )
          }
          isSaving={false}
          saveLabel="Save access"
          onDiscard={() => {
            setTyped(null);
            setReason("");
            setIsChecked(false);
          }}
          onSave={askToSave}
        />
      ) : null}

      <ConfirmDialog
        open={isReviewing}
        onOpenChange={(open) => {
          setIsReviewing(open);
          setFailure("");
          setIsReasonMissing(false);
        }}
        title={`Change what ${person.name} can do?`}
        description={`${changeText(shown, false)}.`}
        confirmLabel="Save access"
        cancelLabel="Go back"
        className="sm:max-w-lg"
        onConfirm={save}
      >
        <div className="min-w-0 space-y-3">
          <div className="max-h-[38dvh] space-y-3 overflow-y-auto rounded-xl border border-border/60 bg-muted/40 p-3 text-sm">
            {shown.changes.map(({ where: place, screens }, position) => (
              // By position: two projects can share a name, and the list only ever changes whole.
              <div key={position}>
                <p className="font-semibold [overflow-wrap:anywhere]">{place}</p>
                <ul className="mt-1 space-y-1.5">
                  {screens.map(({ resource, label, added, removed }) => (
                    <li key={resource}>
                      {label}
                      {added.length ? (
                        <span className="block pl-3 text-emerald-700">
                          Add: <b>{added.join(", ")}</b>
                        </span>
                      ) : null}
                      {removed.length ? (
                        <span className="block pl-3 text-rose-700">
                          Take away: <b>{removed.join(", ")}</b>
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <SettingsField
            id="access-reason"
            label="Reason"
            required={shown.removed > 0}
            error={isReasonMissing ? "Say why access is being taken away." : undefined}
          >
            {(control) => (
              <Input
                {...control}
                value={reason}
                maxLength={300}
                autoComplete="off"
                placeholder="For example: joined the site team"
                className={isReasonMissing ? INVALID_CONTROL : undefined}
                onChange={(event) => {
                  setReason(event.target.value);
                  setIsReasonMissing(false);
                }}
              />
            )}
          </SettingsField>
          {failure ? <PmLoadError message={failure} /> : null}
        </div>
      </ConfirmDialog>
      <SettingsLeaveGuard when={isDirty} />
    </>
  );
}

/* ── From roles and elsewhere ────────────────────────────────────────────────────────────────── */

const INHERITED_COLUMNS: PmListColumn<AccessLine>[] = [
  { header: "Screen", mobile: "title", cell: (line) => <span className="font-medium">{line.screen}</span> },
  { header: "Project", cell: (line) => line.place },
  {
    header: "Rights",
    cell: (line) => <span className="block min-w-[12rem] max-w-xl whitespace-normal max-sm:min-w-0">{line.rights}</span>,
  },
  { header: "Given by", cell: (line) => <span className="[overflow-wrap:anywhere]">{line.from}</span> },
];

function InheritedRights({ lines, accessManagementHref }: { lines: AccessLine[]; accessManagementHref?: string }) {
  if (lines.length === 0) {
    return (
      <div className="rounded-2xl border border-border/60 bg-card shadow-sm">
        <PmEmptyState icon={ShieldCheck} title="No Project Management rights from roles" />
      </div>
    );
  }
  return (
    <>
      <p className="text-sm text-muted-foreground">
        These work alongside what is given here. They are changed in{" "}
        {accessManagementHref ? (
          <Link href={accessManagementHref} className="font-semibold text-violet-700 underline underline-offset-2">
            Access Management
          </Link>
        ) : (
          "Access Management"
        )}
        .
      </p>
      <PmDataList rows={lines} columns={INHERITED_COLUMNS} dense maxHeightClassName="sm:max-h-[65vh]" />
    </>
  );
}
