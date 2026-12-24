"use client";

/**
 * New / Edit client: who they are, who to call, how they pay, and what their contract asks of the
 * company. Something wrong is said beside its field once the field is left; what is missing, after
 * a try to save.
 *
 * Props only: the page runs the same checks on a fresh list and writes (`onSave`), so this renders
 * the same with made-up data in a browser probe.
 */

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { InfoTip } from "@/components/shared/info-tip";
import { SuffixInput } from "@/components/project-management/dpr/sub-item-dialog-parts";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import {
  INVALID_CONTROL,
  SettingsField,
  focusSettingsField,
} from "@/components/project-management/settings-form-kit";
import { SettingsLeaveGuard, useGuardedClose } from "@/components/project-management/settings-unsaved";
import type { PMFieldSetting } from "@/components/project-management/use-field-control";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  EMPTY_CLIENT_FORM,
  clientFormNotes,
  clientFormProblems,
  clientToForm,
  clientWithSameGstin,
  firstClientProblem,
  isClientFormChanged,
  isNewGstin,
  type ClientForm,
  type ClientFormField,
  type ClientRecord,
  type ClientStatus,
} from "@/lib/project-management-settings-clients";
import { checkGstin, normaliseTaxId } from "@/lib/statutory";
import { cn } from "@/lib/utils";

/** Saved, or why not — with the field it is about, when it is about one. */
export type ClientSaveResult = { saved: true } | { saved: false; message: string; field?: ClientFormField };

/* ── The fields ────────────────────────────────────────────────────────────────────────────── */

/** The fields that genuinely belong together. A section whose fields are all hidden is not drawn. */
const SECTIONS: ReadonlyArray<{ title: string; info?: string; columns: string; fields: readonly ClientFormField[] }> = [
  {
    title: "Contact",
    columns: "sm:grid-cols-3",
    fields: ["contactName", "contactPhone", "contactEmail"],
  },
  {
    title: "Payment",
    columns: "sm:grid-cols-3",
    fields: ["paymentTermsDays", "retentionPct", "defaultTdsPct"],
  },
  {
    title: "Flow-down terms",
    info: "What this client's contract asks of the company. For a project linked to this client, a purchase order starts from these terms and is checked against them.",
    columns: "sm:grid-cols-3",
    fields: ["warrantyMonths", "ldRatePct", "ldCapPct", "performanceSecurityPct", "inspectionRegime"],
  },
];

const UNITS: Partial<Record<ClientFormField, string>> = {
  paymentTermsDays: "days",
  retentionPct: "%",
  defaultTdsPct: "%",
  warrantyMonths: "months",
  ldRatePct: "%/week",
  ldCapPct: "%",
  performanceSecurityPct: "%",
};

const PLACEHOLDERS: Partial<Record<ClientFormField, string>> = {
  name: "For example: Power Grid Corporation of India",
  gstin: "15 characters",
  pan: "10 characters",
  pinCode: "6 digits",
  contactPhone: "10 digits",
  contactEmail: "accounts@client.com",
  inspectionRegime: "For example: at the works, 15 days' notice",
};

const FIELD_INFO: Partial<Record<ClientFormField, string>> = {
  name: "The projects of this client take a new name too, so it shows wherever they do.",
  paymentTermsDays:
    "In Bill Tracking a bill to this client falls due this many days on, unless its project has credit days of its own.",
  inspectionRegime: "What the client wants inspected before goods leave the works, by whom, and with how much notice.",
};

const WIDE: ReadonlySet<ClientFormField> = new Set(["name", "address", "inspectionRegime"]);

const fieldId = (key: ClientFormField) => `client-${key}`;

/* ── The dialog ────────────────────────────────────────────────────────────────────────────── */

export interface ClientDialogProps {
  /** The client being changed; null for a new one. */
  editing: ClientRecord | null;
  /** Every client, for the "already exists" checks. */
  clients: readonly ClientRecord[];
  /** Field Control: label, visible and required per field. */
  setting: (key: string) => PMFieldSetting;
  onClose: () => void;
  /** `sharesWith`: the id of the client this person agreed may have the same GSTIN. */
  onSave: (form: ClientForm, editing: ClientRecord | null, sharesWith: string | null) => Promise<ClientSaveResult>;
}

export function ClientDialog({ open, ...props }: ClientDialogProps & { open: boolean }) {
  // Mounted only while open, so every opening starts from what is stored.
  return open ? <ClientEditor key={props.editing?.id ?? "new"} {...props} /> : null;
}

function ClientEditor({ editing, clients, setting, onClose, onSave }: ClientDialogProps) {
  const [initial] = useState<ClientForm>(() => (editing ? clientToForm(editing) : EMPTY_CLIENT_FORM));
  const [form, setForm] = useState<ClientForm>(initial);
  const [left, setLeft] = useState<ReadonlySet<ClientFormField>>(new Set());
  const [hasTried, setHasTried] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [refusal, setRefusal] = useState("");
  /** Another client with the GSTIN being saved: asked about, not refused. */
  const [twin, setTwin] = useState<ClientRecord | null>(null);
  const [isTwinOpen, setIsTwinOpen] = useState(false);

  const isDirty = isClientFormChanged(form, initial);
  const { requestClose, question } = useGuardedClose({ isDirty, isSaving, onClose });

  const problems = clientFormProblems({ form, editing, clients, setting });
  const notes = clientFormNotes({ form, editing, clients, setting });

  const problemWith = (key: ClientFormField): string | undefined => {
    if (hasTried) return problems[key];
    // A pair is wrong together, so either being left is enough.
    const isLeft = left.has(key) || (key === "pan" && left.has("gstin")) || (key === "ldRatePct" && left.has("ldCapPct"));
    return isLeft && form[key].trim() ? problems[key] : undefined;
  };

  const change = (key: ClientFormField, value: string) => {
    // A complete GSTIN holds the PAN, so it need not be typed twice.
    const pan = key === "gstin" && setting("pan").visible ? checkGstin(value).pan : undefined;
    setForm((current) => ({ ...current, [key]: value, ...(pan && !current.pan.trim() ? { pan } : {}) }));
  };

  const leave = (key: ClientFormField) => {
    setLeft((current) => (current.has(key) ? current : new Set(current).add(key)));
    if (key === "gstin" || key === "pan") setForm((current) => ({ ...current, [key]: normaliseTaxId(current[key]) }));
  };

  const save = async (sharesWith: string | null) => {
    setHasTried(true);
    setRefusal("");
    const first = firstClientProblem(problems);
    if (first) {
      focusSettingsField(fieldId(first.field));
      return;
    }
    if (editing && !isDirty) {
      onClose();
      return;
    }
    const other = isNewGstin(form, editing) ? clientWithSameGstin(form, editing, clients) : undefined;
    if (other && other.id !== sharesWith) {
      setTwin(other);
      setIsTwinOpen(true);
      return;
    }
    setIsSaving(true);
    const result = await onSave(form, editing, sharesWith).catch(
      (): ClientSaveResult => ({ saved: false, message: "The client could not be saved. Please try again." }),
    );
    if (result.saved) {
      onClose();
      return;
    }
    setIsSaving(false);
    setRefusal(result.message);
    if (result.field) focusSettingsField(fieldId(result.field));
  };

  const field = (key: ClientFormField, className?: string) => {
    const { visible, required, label } = setting(key);
    if (!visible && key !== "name") return null;
    const error = problemWith(key);
    const unit = UNITS[key];
    return (
      <SettingsField
        key={key}
        id={fieldId(key)}
        label={label}
        required={required || key === "name"}
        info={key === "name" && !editing ? undefined : FIELD_INFO[key]}
        error={error}
        note={notes[key]}
        className={cn(WIDE.has(key) && "sm:col-span-2", className)}
      >
        {(control) => {
          const input = {
            ...control,
            value: form[key],
            placeholder: PLACEHOLDERS[key],
            autoComplete: "off",
            onBlur: () => leave(key),
          };
          if (key === "address") {
            return (
              <Textarea
                {...input}
                rows={2}
                className={cn("min-h-[4.5rem]", error && INVALID_CONTROL)}
                onChange={(event) => change(key, event.target.value)}
              />
            );
          }
          if (unit) {
            return (
              <SuffixInput
                {...input}
                suffix={unit}
                inputMode="decimal"
                className={cn(error && INVALID_CONTROL)}
                onChange={(event) => change(key, event.target.value)}
              />
            );
          }
          return (
            <Input
              {...input}
              autoFocus={key === "name" && !editing}
              type={key === "contactPhone" ? "tel" : key === "contactEmail" ? "email" : "text"}
              inputMode={key === "pinCode" ? "numeric" : undefined}
              className={cn(
                (key === "gstin" || key === "pan") && "uppercase placeholder:normal-case",
                error && INVALID_CONTROL,
              )}
              onChange={(event) => change(key, event.target.value)}
            />
          );
        }}
      </SettingsField>
    );
  };

  return (
    <Dialog open onOpenChange={(next) => (next ? undefined : requestClose())}>
      <DialogContent className={cn(PM_DIALOG.contentTall, "sm:max-w-3xl")}>
        <DialogHeader className={PM_DIALOG.header}>
          <DialogTitle>{editing ? "Edit client" : "New client"}</DialogTitle>
          <DialogDescription className={cn("truncate", !editing && "sr-only")} title={editing?.name}>
            {editing ? editing.name : "Only the name is needed. The rest can be filled in later."}
          </DialogDescription>
        </DialogHeader>

        {/* Held still while it saves: what is being saved is what is on screen. */}
        <div className={cn(PM_DIALOG.bodyScroll, "space-y-5")} inert={isSaving}>
          {refusal ? <PmLoadError message={refusal} /> : null}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {field("name")}
            {field("gstin")}
            {field("pan")}
            {field("address")}
            {field("pinCode")}
            <SettingsField
              id="client-status"
              label="Status"
              info="An inactive client keeps its terms and its place in this list, but is not offered for a new receipt or a project."
            >
              {(control) => (
                <Select
                  value={form.status}
                  onValueChange={(status) => setForm((current) => ({ ...current, status: status as ClientStatus }))}
                >
                  <SelectTrigger {...control} className="text-left">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Active">Active</SelectItem>
                    <SelectItem value="Inactive">Inactive</SelectItem>
                  </SelectContent>
                </Select>
              )}
            </SettingsField>
          </div>

          {SECTIONS.map(({ title, info, columns, fields }) => {
            const shown = fields.filter((key) => setting(key).visible);
            if (shown.length === 0) return null;
            return (
              <section key={title} aria-label={title} className="space-y-3 border-t border-border/60 pt-4">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold">
                  {title}
                  {info ? (
                    <InfoTip label={`About ${title.toLowerCase()}`} className="hr-inline-action -my-2.5 h-9 w-9">
                      {info}
                    </InfoTip>
                  ) : null}
                </h3>
                <div className={cn("grid grid-cols-1 gap-4", columns)}>{shown.map((key) => field(key))}</div>
              </section>
            );
          })}
        </div>

        <DialogFooter className={PM_DIALOG.footer}>
          <Button type="button" variant="outline" disabled={isSaving} onClick={requestClose}>
            Cancel
          </Button>
          <Button type="button" disabled={isSaving} onClick={() => void save(null)}>
            {isSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            {isSaving ? "Saving…" : editing ? "Save changes" : "Create client"}
          </Button>
        </DialogFooter>
      </DialogContent>

      <ConfirmDialog
        open={isTwinOpen}
        onOpenChange={setIsTwinOpen}
        title="Two clients with the same GSTIN?"
        description={
          <>
            “{twin?.name || "Another client"}” already has {normaliseTaxId(form.gstin)}. Save this one as well only if it
            is a separate office of the same company.
          </>
        }
        confirmLabel="Save it as well"
        cancelLabel="Go back"
        onConfirm={() => {
          void save(twin?.id ?? null);
        }}
      />
      {question}
      {/* A minimised dialog leaves the page behind it usable, with this form still open. */}
      <SettingsLeaveGuard when={isDirty} />
    </Dialog>
  );
}
