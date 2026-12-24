"use client";

/**
 * The New / Edit project wizard of Settings › Manage Projects: three steps — Project details,
 * Scope & team, Review & activate.
 *
 * Presentational only: no Firestore, no auth. The page passes the data, the Field Control accessor
 * and `onSave`, which runs every rule again on a list it has just read before it writes. The checks
 * here are the same ones (`project-management-project-form.ts`), shown beside the fields.
 *
 * The client and the contract value are the company project's own: the form shows what the one chosen
 * holds, and a save writes back only what was changed here.
 *
 * Only Project Name and Global Project are needed, for any status, Active included (the user's rule,
 * 2026-11-16). Create works from step 1, so Scope & team and Review can be skipped; the review step
 * names the details still blank as a reminder, not a block. A later step opens only once Project
 * details is right. Field Control can still make the client, the contract value, the description or
 * the dates required.
 */

import { useMemo, useState, type ReactNode } from "react";
import { AlertTriangle, Check, Loader2, X } from "lucide-react";
import { formatINRCompact } from "@/lib/bill-tracking/money";
import { personSearchText, type PersonLike } from "@/lib/people-directory";
import {
  PM_TEAM_ROLES,
  PROJECT_SCOPES,
  PROJECT_TYPES,
  missingOptionalDetails,
  resolveLifecycle,
  type PmProjectTeam,
  type ProjectLifecycleState,
  type ProjectScope,
  type ProjectType,
} from "@/lib/project-management-projects";
import {
  UNLINKED_CLIENT,
  amountText,
  companyDetails,
  emptyMappingForm,
  firstProjectProblem,
  isProjectFormChanged,
  lifecycleChoices,
  mappingToForm,
  onCompanyProject,
  projectDays,
  projectFormProblems,
  projectWithSameCode,
  readAmount,
  type MappingForm,
  type ProjectFormField,
  type ProjectMapping,
} from "@/lib/project-management-project-form";
import { projectDate } from "@/lib/project-management-projects-register";
import type { Client, Project } from "@/lib/types";
import type { PMFieldSetting } from "@/components/project-management/use-field-control";
import { InfoTip } from "@/components/shared/info-tip";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import {
  INVALID_CONTROL,
  SettingsField,
  SettingsFieldError,
  SettingsPicker,
  focusSettingsField,
  personLine,
  type SettingsPickerOption,
} from "@/components/project-management/settings-form-kit";
import { SettingsLeaveGuard, useGuardedClose } from "@/components/project-management/settings-unsaved";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

/* ── What it is given ──────────────────────────────────────────────────────────────────────── */

export type MappingGlobalProject = Pick<
  Project,
  "id" | "projectName" | "projectSite" | "siteCode" | "clientId" | "clientName" | "contractValue"
>;

export type MappingClient = Pick<Client, "id" | "name" | "gstin" | "status">;

export interface MappingStaffMember extends PersonLike {
  id: string;
  name: string;
  /** Closed logins are not offered, but whoever is already on a project keeps their name there. */
  isActive: boolean;
}

/** Saved, or why not — with the field it is about, when it is about one. */
export type ProjectSaveResult = { saved: true } | { saved: false; message: string; field?: ProjectFormField };

/* ── Steps, statuses, scopes ───────────────────────────────────────────────────────────────── */

/** Three steps, because the fields genuinely group into three decisions: what and where it is,
 * who runs it, and whether it is ready to go live. */
const WIZARD_STEPS = [
  { label: "Project details", short: "Details" },
  { label: "Scope & team", short: "Team" },
  { label: "Review & activate", short: "Review" },
] as const;
const LAST_STEP = WIZARD_STEPS.length - 1;

const SCOPE_LINE: Record<ProjectScope, string> = {
  Design: "Design and engineering",
  Supply: "Materials, orders and dispatch",
  Civil: "Site works and progress",
  Testing: "Testing and commissioning",
};

/** What each status means for the people who use the project. */
const STATUS_LINE: Record<ProjectLifecycleState, string> = {
  Draft: "Being set up. It cannot be opened yet.",
  Review: "Waiting for a check before it goes live. It cannot be opened yet.",
  Active: "Live. Everybody with access can open it.",
  "On Hold": "Stopped for now. It cannot be opened until it is Active again.",
  Completed: "The work is finished. It cannot be opened.",
  Closed: "Finished and closed. Only On Hold can follow.",
};

/** A Radix Select cannot hold an empty value. */
const NO_TYPE = "none";

const FIELD_IDS: Record<ProjectFormField, string> = {
  projectName: "wizard-name",
  globalProjectId: "wizard-global",
  clientId: "wizard-client",
  contractValue: "wizard-contract",
  projectCode: "wizard-code",
  startDate: "wizard-start",
  endDate: "wizard-end",
  description: "wizard-description",
  lifecycle: "wizard-status",
};

/* ── The wizard ────────────────────────────────────────────────────────────────────────────── */

export interface ProjectWizardProps {
  /** The project being changed; null for a new one. */
  editing: ProjectMapping | null;
  /** Every project of the module, for the "already in use" checks. */
  mappings: readonly ProjectMapping[];
  /** Null when they could not be read. */
  globalProjects: readonly MappingGlobalProject[] | null;
  /** Null when they could not be read. */
  clients: readonly MappingClient[] | null;
  /** Null when they could not be read. */
  staff: readonly MappingStaffMember[] | null;
  /** What could not be read, with a way to try again; the form covers the page's own. */
  loadError?: ReactNode;
  /** Field Control: label, visible and required per configurable field. */
  field: (key: string) => PMFieldSetting;
  onClose: () => void;
  onSave: (form: MappingForm, editing: ProjectMapping | null) => Promise<ProjectSaveResult>;
}

export function ProjectWizardDialog({ open, ...props }: ProjectWizardProps & { open: boolean }) {
  // Mounted only while open, so every opening starts from what is stored.
  return open ? <ProjectWizard key={props.editing?.id ?? "new"} {...props} /> : null;
}

function ProjectWizard({
  editing,
  mappings,
  globalProjects,
  clients,
  staff,
  loadError,
  field,
  onClose,
  onSave,
}: ProjectWizardProps) {
  const [initial] = useState<MappingForm>(() => (editing ? mappingToForm(editing) : emptyMappingForm));
  const [form, setForm] = useState<MappingForm>(initial);
  const [step, setStep] = useState(0);
  const [hasTried, setHasTried] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [refusal, setRefusal] = useState("");

  const globalById = useMemo(
    () => new Map((globalProjects ?? []).map((project) => [project.id, project])),
    [globalProjects],
  );
  /** The company project the form stands on; none until one is chosen, and none that could not be read. */
  const company = globalById.get(form.globalProjectId);

  const isDirty = isProjectFormChanged(form, initial, company);
  const { requestClose, question } = useGuardedClose({ isDirty, isSaving, onClose });

  const set = <K extends keyof MappingForm>(key: K, value: MappingForm[K]) =>
    setForm((current) => ({ ...current, [key]: value }));

  const problems = projectFormProblems({
    form,
    editing,
    mappings,
    knownGlobalIds: globalProjects ? new Set(globalById.keys()) : null,
    company,
    hasClients: clients !== null,
    setting: field,
  });
  const { lifecycle: statusProblem, ...detailProblems } = problems;

  /** What is wrong with something typed is said at once; what is missing, after a try to go on. */
  const problemWith = (key: ProjectFormField): string | undefined => {
    const hasTyped =
      key === "startDate" || key === "endDate"
        ? Boolean(form.startDate && form.endDate)
        : key === "projectName"
          ? Boolean(form.projectName.trim())
          : Boolean(form[key]);
    return hasTried || hasTyped ? problems[key] : undefined;
  };

  const show = (key: ProjectFormField) => {
    setStep(key === "lifecycle" ? LAST_STEP : 0);
    focusSettingsField(FIELD_IDS[key]);
  };

  const goTo = (next: number) => {
    const first = next > 0 ? firstProjectProblem(detailProblems) : null;
    if (first) {
      setHasTried(true);
      show(first.field);
      return;
    }
    setStep(Math.max(0, Math.min(LAST_STEP, next)));
  };

  const save = async () => {
    setHasTried(true);
    setRefusal("");
    const first = firstProjectProblem(problems);
    if (first) {
      show(first.field);
      return;
    }
    if (editing && !isDirty) {
      onClose();
      return;
    }
    setIsSaving(true);
    const result = await onSave(form, editing).catch(
      (): ProjectSaveResult => ({ saved: false, message: "The project could not be saved. Please try again." }),
    );
    if (result.saved) {
      onClose();
      return;
    }
    setIsSaving(false);
    setRefusal(result.message);
    if (result.field) show(result.field);
  };

  /* People */
  const peopleOptions = useMemo<SettingsPickerOption[]>(
    () =>
      (staff ?? [])
        .filter((member) => member.isActive)
        .map((member) => ({ value: member.id, label: personLine(member), search: personSearchText(member) })),
    [staff],
  );
  const nameOf = (id: string | undefined): string => {
    if (!id) return "";
    const member = staff?.find((candidate) => candidate.id === id);
    if (member) return member.isActive ? personLine(member) : `${personLine(member)} · no longer active`;
    const name =
      id === editing?.projectManagerId
        ? editing.projectManagerName
        : id === editing?.siteInChargeId
          ? editing.siteInChargeName
          : "";
    // Without the list of people there is no telling whether the login is still open.
    return staff ? `${name || "Unknown person"} · no longer active` : name || "Chosen";
  };
  const peopleNote = staff ? undefined : "The people could not be loaded, so this cannot be changed now.";

  const globalOptions: SettingsPickerOption[] = (globalProjects ?? []).map((project) => {
    const mappedAs = mappings.find(
      (mapping) => mapping.id !== editing?.id && mapping.globalProjectId === project.id,
    );
    return {
      value: project.id,
      label: `${project.projectName || "Unnamed project"}${project.siteCode ? ` (${project.siteCode})` : ""}`,
      search: [project.projectSite, project.clientName].filter(Boolean).join(" "),
      blocked: mappedAs ? `Already mapped as ${mappedAs.projectName || "another project"}` : undefined,
    };
  });
  const storedGlobalName = form.globalProjectId === editing?.globalProjectId ? (editing?.globalProjectName ?? "") : "";

  const nameSetting = field("projectName");
  const globalSetting = field("globalProjectId");
  const clientSetting = field("clientId");
  const contractSetting = field("contractValue");
  const descriptionSetting = field("description");
  const startSetting = field("startDate");
  const endSetting = field("endDate");
  const days = projectDays(form.startDate, form.endDate);
  const sameCode = projectWithSameCode(form, editing, mappings);

  /* The client and the contract value, both kept on the company project */
  const details = companyDetails(form, company);
  const { amount } = readAmount(details.contractValue);
  const client = clients?.find(({ id }) => id === details.clientId);
  const clientOptions: SettingsPickerOption[] = (clients ?? []).map(({ id, name, gstin, status }) => ({
    value: id,
    label: name || "Unnamed client",
    search: gstin,
    blocked: status === "Inactive" && id !== company?.clientId ? "Inactive in Settings › Clients" : undefined,
  }));
  /** What a client that is not in the list is called: the company project keeps its name. */
  const keptName = (form.clientId === undefined && company?.clientName?.trim()) || "Unknown client";
  const unlistedClient = !clients
    ? keptName
    : `${keptName} ${details.clientId === UNLINKED_CLIENT ? "(not linked to a client)" : "(no longer exists)"}`;
  const clientNote = !clients
    ? "The clients could not be loaded, so this cannot be changed now."
    : clients.length === 0
      ? "There are no clients yet. They are added in Settings › Clients."
      : client?.status === "Inactive"
        ? "This client is Inactive in Settings › Clients."
        : undefined;
  const isPair = clientSetting.visible && contractSetting.visible;
  const keptOnCompany = `${[clientSetting, contractSetting]
    .filter(({ visible }) => visible)
    .map(({ label }) => label)
    .join(" and ")} ${isPair ? "are" : "is"} kept on the company project, so what is entered here also shows in Bill Tracking, Billing Recon and Tour & Travel.`;
  /** Why neither can be given when the form stands on no company project. */
  const noCompany = globalProjects ? "Needs a global project" : "Not loaded";

  const stillBlank = [
    ...(company && clientSetting.visible && !details.clientId ? [clientSetting.label] : []),
    ...(company && contractSetting.visible && amount === null ? [contractSetting.label] : []),
    ...missingOptionalDetails(form),
  ];
  const scopes = form.scopes ?? [];
  const lifecycle = form.lifecycle ?? "Draft";
  const isStopping = editing !== null && resolveLifecycle(editing) === "Active" && lifecycle !== "Active";
  const isLast = step === LAST_STEP;

  return (
    <Dialog open onOpenChange={(next) => (next ? undefined : requestClose())}>
      <DialogContent className={cn(PM_DIALOG.contentTall, "sm:max-w-3xl")}>
        <DialogHeader className={PM_DIALOG.header}>
          <DialogTitle>{editing ? "Edit project" : "New project"}</DialogTitle>
          <DialogDescription className={cn("truncate", !editing && "sr-only")} title={editing?.projectName}>
            {editing ? editing.projectName : "Name the project and choose the global project it belongs to."}
          </DialogDescription>
        </DialogHeader>

        <nav aria-label="Steps">
          <ol className="grid grid-cols-3 gap-2">
            {WIZARD_STEPS.map(({ label, short }, index) => {
              const isCurrent = index === step;
              const isDone = index < step;
              return (
                <li key={label} className="min-w-0">
                  <button
                    type="button"
                    aria-current={isCurrent ? "step" : undefined}
                    aria-label={`Step ${index + 1}: ${label}`}
                    disabled={isSaving}
                    onClick={() => goTo(index)}
                    className={cn(
                      "flex w-full min-w-0 items-center gap-2 rounded-xl border px-2.5 py-2 text-left text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      isCurrent
                        ? "border-violet-200 bg-violet-50 text-violet-900"
                        : "border-border text-muted-foreground hover:bg-muted",
                    )}
                  >
                    <span
                      className={cn(
                        "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold",
                        isCurrent
                          ? "bg-violet-700 text-white"
                          : isDone
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-muted text-muted-foreground",
                      )}
                      aria-hidden="true"
                    >
                      {isDone ? <Check className="h-3.5 w-3.5" /> : index + 1}
                    </span>
                    <span className="truncate sm:hidden">{short}</span>
                    <span className="hidden truncate sm:block">{label}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>

        {/* Held still while it saves: what is being saved is what is on screen. */}
        <div className={PM_DIALOG.bodyScroll} inert={isSaving}>
          {refusal ? <PmLoadError message={refusal} /> : null}
          {loadError}

          {step === 0 ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <SettingsField
                id={FIELD_IDS.projectName}
                label={nameSetting.label}
                required
                error={problemWith("projectName")}
                className="sm:col-span-2"
              >
                {(control) => (
                  <Input
                    {...control}
                    autoFocus={!editing}
                    autoComplete="off"
                    placeholder="For example: 765 kV Raipur Line"
                    value={form.projectName}
                    className={cn(problemWith("projectName") && INVALID_CONTROL)}
                    onChange={(event) => set("projectName", event.target.value)}
                  />
                )}
              </SettingsField>

              <SettingsField
                id={FIELD_IDS.globalProjectId}
                label={globalSetting.label}
                required
                info="The company's own project record. The site comes from it, and every module that shares the project finds it by this."
                error={problemWith("globalProjectId")}
                note={
                  globalProjects
                    ? company?.projectSite || undefined
                    : "The global projects could not be loaded, so this cannot be changed now."
                }
                className="sm:col-span-2"
              >
                {(control) => (
                  <SettingsPicker
                    control={control}
                    value={form.globalProjectId}
                    options={globalOptions}
                    placeholder="Choose the global project"
                    searchLabel="Search projects"
                    valueLabel={storedGlobalName ? `${storedGlobalName}${globalProjects ? " (no longer exists)" : ""}` : ""}
                    disabled={!globalProjects}
                    invalid={Boolean(problemWith("globalProjectId"))}
                    onChange={(value) => {
                      const chosen = globalById.get(value);
                      setForm((current) => ({
                        ...onCompanyProject(current, value),
                        // Most projects keep the company's name for them; it can still be changed.
                        projectName: current.projectName.trim() || (editing ? current.projectName : (chosen?.projectName ?? "")),
                      }));
                    }}
                  />
                )}
              </SettingsField>

              {clientSetting.visible ? (
                <SettingsField
                  id={FIELD_IDS.clientId}
                  label={clientSetting.label}
                  required={clientSetting.required}
                  info={keptOnCompany}
                  error={problemWith("clientId")}
                  note={clientNote}
                  className={cn(!isPair && "sm:col-span-2")}
                >
                  {(control) => (
                    <SettingsPicker
                      control={control}
                      value={details.clientId}
                      options={clientOptions}
                      placeholder={company ? "Choose the client" : noCompany}
                      searchLabel="Search clients"
                      clearLabel="No client"
                      valueLabel={unlistedClient}
                      disabled={!company || !clients}
                      invalid={Boolean(problemWith("clientId"))}
                      onChange={(value) => set("clientId", value)}
                    />
                  )}
                </SettingsField>
              ) : null}

              {contractSetting.visible ? (
                <SettingsField
                  id={FIELD_IDS.contractValue}
                  label={contractSetting.label}
                  required={contractSetting.required}
                  info={isPair ? undefined : keptOnCompany}
                  error={problemWith("contractValue")}
                  note={amount !== null && amount >= 1e5 ? formatINRCompact(amount) : undefined}
                  className={cn(!isPair && "sm:col-span-2")}
                >
                  {(control) => (
                    <div className="relative">
                      <span
                        className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-muted-foreground"
                        aria-hidden="true"
                      >
                        ₹
                      </span>
                      <Input
                        {...control}
                        inputMode="decimal"
                        autoComplete="off"
                        disabled={!company}
                        placeholder={company ? "For example: 12,50,00,000" : noCompany}
                        value={details.contractValue}
                        className={cn("pl-7 tabular-nums", problemWith("contractValue") && INVALID_CONTROL)}
                        onChange={(event) => set("contractValue", event.target.value)}
                        onBlur={() => {
                          // Typed in one run of digits, a figure this long is hard to check: put the commas in.
                          const typed = readAmount(details.contractValue);
                          if (form.contractValue !== undefined && !typed.problem) set("contractValue", amountText(typed.amount));
                        }}
                      />
                    </div>
                  )}
                </SettingsField>
              ) : null}

              <SettingsField
                id={FIELD_IDS.projectCode}
                label="Project Code"
                error={problemWith("projectCode")}
                note={sameCode ? `${sameCode.projectName || "Another project"} has this code too.` : undefined}
              >
                {(control) => (
                  <Input
                    {...control}
                    autoComplete="off"
                    placeholder="SEL/PRJ/0031"
                    value={form.projectCode ?? ""}
                    className={cn(problemWith("projectCode") && INVALID_CONTROL)}
                    onChange={(event) => set("projectCode", event.target.value)}
                  />
                )}
              </SettingsField>

              <SettingsField id="wizard-type" label="Project Type">
                {(control) => (
                  <Select
                    value={form.projectType ?? NO_TYPE}
                    onValueChange={(value) => set("projectType", value === NO_TYPE ? undefined : (value as ProjectType))}
                  >
                    <SelectTrigger {...control} className="text-left">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NO_TYPE}>Not chosen</SelectItem>
                      {PROJECT_TYPES.map((type) => (
                        <SelectItem key={type} value={type}>
                          {type}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </SettingsField>

              {startSetting.visible ? (
                <SettingsField
                  id={FIELD_IDS.startDate}
                  label={startSetting.label}
                  required={startSetting.required}
                  error={problemWith("startDate")}
                >
                  {(control) => (
                    <Input
                      {...control}
                      type="date"
                      max={form.endDate || undefined}
                      value={form.startDate ?? ""}
                      className={cn(problemWith("startDate") && INVALID_CONTROL)}
                      onChange={(event) => set("startDate", event.target.value)}
                    />
                  )}
                </SettingsField>
              ) : null}

              {endSetting.visible ? (
                <SettingsField
                  id={FIELD_IDS.endDate}
                  label={endSetting.label}
                  required={endSetting.required}
                  error={problemWith("endDate")}
                  note={days === null ? undefined : `${days.toLocaleString("en-IN")} day${days === 1 ? "" : "s"} from start to end`}
                >
                  {(control) => (
                    <Input
                      {...control}
                      type="date"
                      min={form.startDate || undefined}
                      value={form.endDate ?? ""}
                      className={cn(problemWith("endDate") && INVALID_CONTROL)}
                      onChange={(event) => set("endDate", event.target.value)}
                    />
                  )}
                </SettingsField>
              ) : null}

              {descriptionSetting.visible ? (
                <SettingsField
                  id={FIELD_IDS.description}
                  label={descriptionSetting.label}
                  required={descriptionSetting.required}
                  error={problemWith("description")}
                  className="sm:col-span-2"
                >
                  {(control) => (
                    <Textarea
                      {...control}
                      rows={2}
                      value={form.description ?? ""}
                      className={cn("min-h-[64px]", problemWith("description") && INVALID_CONTROL)}
                      onChange={(event) => set("description", event.target.value)}
                    />
                  )}
                </SettingsField>
              ) : null}
            </div>
          ) : null}

          {step === 1 ? (
            <div className="space-y-5">
              <fieldset className="min-w-0">
                <legend className="mb-1.5 flex items-center gap-2 text-sm font-medium">
                  Scope
                  <InfoTip label="About the scope" className="hr-inline-action -m-2.5 h-9 w-9">
                    The kinds of work this project really runs. It decides which way a BOQ line goes and which parts of
                    the project are shown. With none ticked, everything is shown.
                  </InfoTip>
                </legend>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {PROJECT_SCOPES.map((scope) => {
                    const isOn = scopes.includes(scope);
                    return (
                      <Label
                        key={scope}
                        className={cn(
                          "flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border p-3 font-normal leading-snug transition-colors",
                          isOn ? "border-violet-200 bg-violet-50 text-violet-950" : "border-border hover:bg-muted",
                        )}
                      >
                        <Checkbox
                          className="mt-0.5"
                          checked={isOn}
                          onCheckedChange={(checked) =>
                            set(
                              "scopes",
                              checked === true ? [...scopes, scope] : scopes.filter((item) => item !== scope),
                            )
                          }
                        />
                        <span className="min-w-0">
                          <span className="block font-semibold">{scope}</span>
                          <span className="block text-xs text-muted-foreground">{SCOPE_LINE[scope]}</span>
                        </span>
                      </Label>
                    );
                  })}
                </div>
              </fieldset>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <SettingsField id="wizard-manager" label="Project Manager" note={peopleNote}>
                  {(control) => (
                    <SettingsPicker
                      control={control}
                      value={form.projectManagerId ?? ""}
                      options={peopleOptions}
                      placeholder="Choose a person"
                      searchLabel="Search people"
                      clearLabel="Nobody yet"
                      valueLabel={nameOf(form.projectManagerId)}
                      disabled={!staff}
                      onChange={(value) => set("projectManagerId", value)}
                    />
                  )}
                </SettingsField>
                <SettingsField id="wizard-site" label="Site In-Charge" note={peopleNote}>
                  {(control) => (
                    <SettingsPicker
                      control={control}
                      value={form.siteInChargeId ?? ""}
                      options={peopleOptions}
                      placeholder="Choose a person"
                      searchLabel="Search people"
                      clearLabel="Nobody yet"
                      valueLabel={nameOf(form.siteInChargeId)}
                      disabled={!staff}
                      onChange={(value) => set("siteInChargeId", value)}
                    />
                  )}
                </SettingsField>
              </div>

              <section aria-labelledby="wizard-team-title">
                <h3 id="wizard-team-title" className="mb-2 flex items-center gap-2 text-sm font-medium">
                  Project team
                  <InfoTip label="About the project team" className="hr-inline-action -m-2.5 h-9 w-9">
                    People are linked by their login, so a new name or designation shows here by itself. Being on the
                    team gives nobody access: that is set in Settings › Access.
                  </InfoTip>
                </h3>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {PM_TEAM_ROLES.map((role) => (
                    <TeamRole
                      key={role.key}
                      id={`wizard-team-${role.key}`}
                      label={role.label}
                      members={form.team?.[role.key] ?? []}
                      options={peopleOptions}
                      nameOf={nameOf}
                      disabled={!staff}
                      onChange={(members) => set("team", { ...form.team, [role.key]: members } as PmProjectTeam)}
                    />
                  ))}
                </div>
              </section>
            </div>
          ) : null}

          {step === LAST_STEP ? (
            <div className="space-y-5">
              <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-2xl border border-border/60 bg-card p-4 sm:grid-cols-2">
                <ReviewItem label={nameSetting.label} value={form.projectName.trim()} />
                <ReviewItem label={globalSetting.label} value={company?.projectName || storedGlobalName} />
                {clientSetting.visible ? (
                  <ReviewItem label={clientSetting.label} value={client?.name || (details.clientId ? unlistedClient : "")} />
                ) : null}
                {contractSetting.visible ? (
                  <ReviewItem label={contractSetting.label} value={amount === null ? "" : `₹${amountText(amount)}`} />
                ) : null}
                <ReviewItem label="Project code" value={form.projectCode?.trim()} />
                <ReviewItem label="Project type" value={form.projectType} />
                {startSetting.visible ? <ReviewItem label={startSetting.label} value={projectDate(form.startDate ?? "")} /> : null}
                {endSetting.visible ? <ReviewItem label={endSetting.label} value={projectDate(form.endDate ?? "")} /> : null}
                <ReviewItem label="Scope" value={scopes.join(", ")} />
                <ReviewItem label="Project manager" value={nameOf(form.projectManagerId)} />
                <ReviewItem label="Site in-charge" value={nameOf(form.siteInChargeId)} />
                {PM_TEAM_ROLES.filter((role) => form.team?.[role.key]?.length).map((role) => (
                  <ReviewItem
                    key={role.key}
                    label={`${role.label} team`}
                    value={(form.team?.[role.key] ?? []).map((id) => nameOf(id)).join(", ")}
                  />
                ))}
                {descriptionSetting.visible ? (
                  <ReviewItem label={descriptionSetting.label} value={form.description?.trim()} />
                ) : null}
              </dl>

              {stillBlank.length ? (
                <p className="text-xs text-muted-foreground">
                  Still blank: {stillBlank.join(", ")}. {stillBlank.length === 1 ? "It" : "They"} can be filled in any time
                  with Edit.
                </p>
              ) : null}

              <section aria-labelledby="wizard-status-title">
                <h3 id="wizard-status-title" className="mb-2 text-sm font-medium">
                  Status
                </h3>
                <RadioGroup
                  id={FIELD_IDS.lifecycle}
                  aria-labelledby="wizard-status-title"
                  value={lifecycle}
                  onValueChange={(value) => set("lifecycle", value as ProjectLifecycleState)}
                  className="grid grid-cols-1 gap-2 sm:grid-cols-2"
                >
                  {lifecycleChoices(editing).map((state) => (
                    <Label
                      key={state}
                      className={cn(
                        "flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border p-3 font-normal leading-snug transition-colors",
                        lifecycle === state
                          ? "border-violet-200 bg-violet-50 text-violet-950"
                          : "border-border hover:bg-muted",
                      )}
                    >
                      <RadioGroupItem value={state} className="mt-0.5 shrink-0" />
                      <span className="min-w-0">
                        <span className="block font-semibold">{state}</span>
                        <span className="block text-xs text-muted-foreground">{STATUS_LINE[state]}</span>
                      </span>
                    </Label>
                  ))}
                </RadioGroup>
                {statusProblem ? (
                  <div className="mt-2">
                    <SettingsFieldError>{statusProblem}</SettingsFieldError>
                  </div>
                ) : isStopping ? (
                  <p role="status" className="mt-2 flex items-start gap-2 text-sm text-amber-800">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      Once this is saved nobody can open the project in Project Management until it is Active again. Its
                      records are kept.
                    </span>
                  </p>
                ) : null}
              </section>
            </div>
          ) : null}
        </div>

        <DialogFooter className={PM_DIALOG.footer}>
          <Button
            type="button"
            variant="outline"
            className={cn(isLast && "sm:mr-auto")}
            disabled={step === 0 || isSaving}
            onClick={() => goTo(step - 1)}
          >
            Back
          </Button>
          {isLast ? null : (
            <Button type="button" variant="outline" className="sm:!mr-auto" disabled={isSaving} onClick={() => goTo(step + 1)}>
              Next
            </Button>
          )}
          <Button type="button" variant="outline" disabled={isSaving} onClick={requestClose}>
            Cancel
          </Button>
          <Button type="button" className={cn(isLast && "max-sm:col-span-2")} disabled={isSaving} onClick={() => void save()}>
            {isSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            {isSaving ? "Saving…" : editing ? "Save changes" : "Create project"}
          </Button>
        </DialogFooter>
      </DialogContent>

      {question}
      {/* A minimised dialog leaves the page behind it usable, with this form still open. */}
      <SettingsLeaveGuard when={isDirty} />
    </Dialog>
  );
}

/** One team of the project: who is on it, each with a way off, and a search to add somebody. */
function TeamRole({
  id,
  label,
  members,
  options,
  nameOf,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  members: readonly string[];
  options: readonly SettingsPickerOption[];
  nameOf: (id: string) => string;
  disabled: boolean;
  onChange: (members: string[]) => void;
}) {
  return (
    <SettingsField id={id} label={label} className="rounded-xl border border-border/60 p-3">
      {(control) => (
        <>
          {members.length ? (
            <ul className="flex flex-wrap gap-1.5">
              {members.map((member) => {
                const name = nameOf(member);
                return (
                  <li
                    key={member}
                    className="inline-flex min-w-0 max-w-full items-center rounded-full bg-violet-50 pl-3 text-xs font-medium text-violet-900"
                  >
                    <span className="min-w-0 truncate" title={name}>
                      {name}
                    </span>
                    <button
                      type="button"
                      aria-label={`Take ${name} off ${label}`}
                      disabled={disabled}
                      onClick={() => onChange(members.filter((other) => other !== member))}
                      className="hr-inline-action flex h-9 w-9 shrink-0 items-center justify-center rounded-full hover:bg-violet-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 sm:h-7 sm:w-7"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : null}
          <SettingsPicker
            control={control}
            value=""
            options={options.filter((option) => !members.includes(option.value))}
            placeholder="Add a person"
            searchLabel="Search people"
            disabled={disabled}
            onChange={(value) => (value ? onChange([...members, value]) : undefined)}
          />
        </>
      )}
    </SettingsField>
  );
}

function ReviewItem({ label, value }: { label: string; value?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn("text-sm font-medium [overflow-wrap:anywhere]", !value && "text-muted-foreground")}>{value || "—"}</dd>
    </div>
  );
}
