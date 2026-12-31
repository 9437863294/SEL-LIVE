"use client";

/** The pieces of the settings pages: a draft with its Save button, lists, switches, and naming people. */

import { useMemo, useState, type ReactNode } from "react";
import { Loader2, Plus, Save, Users, X } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { useBG, useBGRecords } from "@/components/bank-guarantee/bg-kit";
import { HrPeoplePicker } from "@/components/hr/hr-form-kit";
import { FormDialog } from "@/components/shared/form-dialog";
import { InfoTip } from "@/components/shared/info-tip";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import {
  namesNobody,
  type BGPeople,
  type BGSettings,
} from "@/lib/bank-guarantee-config";
import { saveBGSettings } from "@/lib/bank-guarantee-service";

export const useBGDraft = <K extends keyof BGSettings>(keys: readonly K[]) =>
  useSettingsDraft(useBG().settings, keys);
/** One page's part of a module's settings, changed here and saved together. */
export function useSettingsDraft<S extends object, K extends keyof S>(
  settings: S,
  keys: readonly K[],
) {
  const [changes, setChanges] = useState<Partial<Pick<S, K>>>({});
  const stored = Object.fromEntries(
    keys.map((key) => [key, settings[key]]),
  ) as Pick<S, K>;
  const draft = { ...stored, ...changes };
  return {
    draft,
    stored,
    // Saved ones stop differing as soon as the stored settings arrive with them.
    dirty: JSON.stringify(draft) !== JSON.stringify(stored),
    change: (next: Partial<Pick<S, K>>) =>
      setChanges((now) => ({ ...now, ...next })),
  };
}

export function SettingsPage({
  draft,
  ...page
}: {
  title: string;
  draft: Partial<BGSettings>;
  dirty: boolean;
  /** Why it cannot be saved as it stands. */
  problem?: string | null;
  children: ReactNode;
}) {
  const { actor, may } = useBG();
  return (
    <SettingsFrame
      {...page}
      backHref="/bank-guarantee/settings"
      backLabel="Back to BG settings"
      mayEdit={may("Edit", "Settings")}
      onSave={() => saveBGSettings(draft, actor)}
    />
  );
}
/** A settings page of any module: its title, Save, what stops it, and its blocks. */
export function SettingsFrame({
  title,
  backHref,
  backLabel,
  mayEdit,
  dirty,
  problem,
  lead,
  onSave,
  children,
}: {
  title: string;
  backHref: string;
  backLabel: string;
  mayEdit: boolean;
  dirty: boolean;
  problem?: string | null;
  /** Above the settings, and open to somebody who may only look: whose settings are shown. */
  lead?: ReactNode;
  onSave: () => Promise<unknown>;
  children: ReactNode;
}) {
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      await onSave();
      toast({ title: "Settings saved" });
    } catch (error) {
      toast({
        title: "The settings were not saved",
        description: error instanceof Error ? error.message : "Try again.",
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="space-y-4">
      <PageHeader
        title={title}
        backHref={backHref}
        backLabel={backLabel}
        actions={
          mayEdit ? (
            <Button
              disabled={saving || !dirty || Boolean(problem)}
              onClick={() => void save()}
            >
              {saving ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Save className="mr-2 h-4 w-4" />
              )}
              Save Changes
            </Button>
          ) : undefined
        }
      />
      {problem && (
        <p role="alert" className="text-sm font-medium text-rose-700">
          {problem}
        </p>
      )}
      {lead}
      {/* Somebody who may only look sees the same page, with nothing to press. */}
      <fieldset disabled={!mayEdit || saving} className="min-w-0 space-y-4">
        {children}
      </fieldset>
    </div>
  );
}

export const Block = ({
  title,
  tip,
  children,
}: {
  title: string;
  tip?: string;
  children: ReactNode;
}) => (
  <Card>
    <CardHeader className="pb-3">
      <div className="flex items-center gap-1.5">
        <CardTitle className="text-base">{title}</CardTitle>
        {tip && <InfoTip label={`About “${title}”`}>{tip}</InfoTip>}
      </div>
    </CardHeader>
    <CardContent className="space-y-3">{children}</CardContent>
  </Card>
);

export function SwitchRow({
  id,
  label,
  tip,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  tip?: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div className="flex min-h-11 items-center justify-between gap-3 rounded-md border px-3 py-2">
      <span className="flex min-w-0 items-center gap-1.5">
        <Label htmlFor={id} className="text-sm font-normal">
          {label}
        </Label>
        {tip && <InfoTip label={`About “${label}”`}>{tip}</InfoTip>}
      </span>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

/** A list kept as it is read: add one, take one out. */
export function ListEditor<T extends string | number>({
  name,
  value,
  onChange,
  read,
  show = String,
  placeholder,
}: {
  name: string;
  value: T[];
  onChange: (value: T[]) => void;
  /** What was typed as an entry, or null when it cannot be one. */
  read: (text: string) => T | null;
  show?: (entry: T) => string;
  placeholder?: string;
}) {
  const [text, setText] = useState("");
  const entry = text.trim() ? read(text.trim()) : null;
  const add = () => {
    if (entry === null) return;
    if (!value.includes(entry)) onChange([...value, entry]);
    setText("");
  };
  return (
    <div className="space-y-2">
      <ul className="flex flex-wrap gap-1.5" aria-label={name}>
        {value.length === 0 && (
          <li className="text-sm text-muted-foreground">None.</li>
        )}
        {value.map((item) => (
          <li
            key={item}
            className="inline-flex max-w-full items-center gap-1 rounded-full border bg-muted py-1 pl-3 pr-1 text-sm"
          >
            <span className="min-w-0 break-words">{show(item)}</span>
            <button
              type="button"
              aria-label={`Remove ${show(item)}`}
              className="rounded-full p-1 text-muted-foreground hover:bg-background hover:text-foreground disabled:opacity-50"
              onClick={() => onChange(value.filter((other) => other !== item))}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </li>
        ))}
      </ul>
      <div className="flex max-w-md gap-2">
        <Input
          aria-label={`Add to ${name}`}
          value={text}
          placeholder={placeholder}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              add();
            }
          }}
        />
        <Button
          type="button"
          variant="outline"
          disabled={entry === null}
          onClick={add}
        >
          <Plus className="mr-1.5 h-4 w-4" />
          Add
        </Button>
      </div>
    </div>
  );
}

const ROLES = ["=roles"];
/** People by name, or by the role they hold. Shown as one line; chosen in a dialog. */
export function PeopleField({
  title,
  value,
  onChange,
  nobodyText,
  lead,
}: {
  title: string;
  value: BGPeople;
  onChange: (value: BGPeople) => void;
  /** What naming nobody means here. */
  nobodyText: string;
  /** Said before the names. */
  lead?: string;
}) {
  const { users } = useAuth();
  const { rows } = useBGRecords(ROLES);
  const [draft, setDraft] = useState<BGPeople | null>(null);
  const people = useMemo(
    () => users.filter((user) => user.status !== "Inactive"),
    [users],
  );
  const roles = rows("roles")
    .filter((role) => role.name && role.status !== "Inactive")
    .map((role) => String(role.name))
    .sort((a, b) => a.localeCompare(b));
  const named = [
    ...value.roles.map((role) => `Role: ${role}`),
    ...value.userIds.map(
      (id) => users.find((user) => user.id === id)?.name || "Former user",
    ),
  ];
  const now = draft ?? value;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {lead && <span className="text-xs font-medium">{lead}</span>}
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => setDraft(value)}
      >
        <Users className="mr-1.5 h-4 w-4" />
        Choose
        <span className="sr-only"> {title}</span>
      </Button>
      <span
        className={
          namesNobody(value) ? "text-sm text-muted-foreground" : "text-sm"
        }
      >
        {namesNobody(value) ? nobodyText : named.join(", ")}
      </span>
      <FormDialog
        open={draft !== null}
        onOpenChange={(open) => !open && setDraft(null)}
        size="lg"
        title={title}
        submitLabel="Done"
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          onChange(now);
          setDraft(null);
        }}
      >
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <div className="space-y-2">
            <p className="text-sm font-medium">People</p>
            <HrPeoplePicker
              people={people}
              value={now.userIds}
              onChange={(userIds) => setDraft({ ...now, userIds })}
            />
          </div>
          <div className="space-y-2">
            <p className="text-sm font-medium">Everyone with the role</p>
            <div className="max-h-80 space-y-0.5 overflow-y-auto rounded-lg border p-1.5">
              {/* A role renamed or removed since stays listed, so it can be unticked. */}
              {[...new Set([...now.roles, ...roles])].map((role) => (
                <label
                  key={role}
                  className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted"
                >
                  <Checkbox
                    checked={now.roles.includes(role)}
                    onCheckedChange={(on) =>
                      setDraft({
                        ...now,
                        roles: on
                          ? [...now.roles, role]
                          : now.roles.filter((other) => other !== role),
                      })
                    }
                  />
                  {role}
                </label>
              ))}
            </div>
          </div>
        </div>
      </FormDialog>
    </div>
  );
}
